"""Regression tests for deployment CA resource generation."""

import importlib.util
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

_spec = importlib.util.spec_from_file_location(
    "prepare_private_ca", Path(__file__).resolve().parents[1] / "prepare_private_ca.py"
)
assert _spec is not None and _spec.loader is not None
trust = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(trust)


def make_certificate(*, ca=True, expired=False, can_sign=True, wrong_signer=False):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Synthetic test certificate")])
    now = datetime.now(UTC)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=3))
        .not_valid_after(now + timedelta(days=-1 if expired else 30))
        .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=can_sign,
                crl_sign=can_sign,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(ec.generate_private_key(ec.SECP256R1()) if wrong_signer else key, hashes.SHA256())
    )
    return certificate, key


class PrivateCaTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        self.ca_path = self.directory / "root.crt"
        self.certificate, self.key = make_certificate()
        self.ca_path.write_bytes(self.certificate.public_bytes(serialization.Encoding.PEM))
        self.fingerprint = self.certificate.fingerprint(hashes.SHA256()).hex()

    def test_scopes_private_root_to_exact_hosts(self):
        xml = ET.fromstring(trust.network_config(["CareQFlow.local", "192.168.1.20", "careqflow.local"]))
        self.assertEqual(xml.find("base-config").attrib, {"cleartextTrafficPermitted": "false"})
        self.assertEqual(
            [item.get("src") for item in xml.findall("base-config/trust-anchors/certificates")],
            ["system"],
        )
        self.assertEqual(xml.find("domain-config").attrib, {"cleartextTrafficPermitted": "false"})
        domains = xml.findall("domain-config/domain")
        self.assertEqual([item.text for item in domains], ["192.168.1.20", "careqflow.local"])
        self.assertTrue(all(item.get("includeSubdomains") == "false" for item in domains))
        self.assertEqual(
            [item.get("src") for item in xml.findall("domain-config/trust-anchors/certificates")],
            ["@raw/careqflow_deployment_ca"],
        )
        self.assertIsNone(xml.find("debug-overrides"))

    def test_rejects_ambiguous_or_unsafe_hosts(self):
        for host in (
            "https://example.local",
            "*.example.local",
            "example.local.",
            "a/b",
            "a:443",
            "127.1",
            "0x7f000001",
            "0177.0.0.1",
            "",
            "a..b",
            "a&b",
            "example.123",
            "[::1]",
        ):
            with self.subTest(host=host), self.assertRaises(ValueError):
                trust.network_config([host])

    def test_rejects_empty_host_list(self):
        with self.assertRaises(ValueError):
            trust.network_config([])

    def test_accepts_pem_and_der(self):
        expected = self.certificate.public_bytes(serialization.Encoding.DER)
        self.assertEqual(trust.load_approved_root(self.ca_path, self.fingerprint), expected)
        self.ca_path.write_bytes(expected)
        self.assertEqual(trust.load_approved_root(self.ca_path, self.fingerprint.upper()), expected)

    def test_rejects_wrong_or_malformed_fingerprint(self):
        for fingerprint in ("0" * 64, "invalid"):
            with self.subTest(fingerprint=fingerprint), self.assertRaises(ValueError):
                trust.load_approved_root(self.ca_path, fingerprint)

    def test_rejects_non_ca_expired_invalid_signature_and_wrong_usage(self):
        for options in ({"ca": False}, {"expired": True}, {"can_sign": False}, {"wrong_signer": True}):
            certificate, _ = make_certificate(**options)
            self.ca_path.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
            with self.subTest(options=options), self.assertRaises(ValueError):
                trust.load_approved_root(self.ca_path, certificate.fingerprint(hashes.SHA256()).hex())

    def test_rejects_certificate_with_private_key_or_extra_certificate(self):
        pem = self.certificate.public_bytes(serialization.Encoding.PEM)
        key = self.key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        der = self.certificate.public_bytes(serialization.Encoding.DER)
        for contents in (pem + key, pem + pem, key, der + b"extra"):
            self.ca_path.write_bytes(contents)
            with self.assertRaises(ValueError):
                trust.load_approved_root(self.ca_path, self.fingerprint)

    def test_creates_only_required_resources_and_refuses_overwrite(self):
        output = self.directory / "resources"
        trust.prepare_overlay(self.ca_path, self.fingerprint, ["careqflow.local"], output)
        self.assertEqual(
            {path.relative_to(output).as_posix() for path in output.rglob("*") if path.is_file()},
            {
                "raw/careqflow_deployment_ca.der",
                "xml/network_security_config.xml",
                "values/trust_policy.xml",
            },
        )
        self.assertEqual(
            (output / "raw/careqflow_deployment_ca.der").read_bytes(),
            self.certificate.public_bytes(serialization.Encoding.DER),
        )
        with self.assertRaises(FileExistsError):
            trust.prepare_overlay(self.ca_path, self.fingerprint, ["careqflow.local"], output)

    def test_trust_policy_changes_with_root_and_host_but_not_host_order(self):
        def policy_for(folder, hosts, fingerprint):
            output = self.directory / folder
            trust.prepare_overlay(self.ca_path, fingerprint, hosts, output)
            return ET.parse(output / "values/trust_policy.xml").findtext("string")

        first = policy_for("first", ["careqflow.local", "192.168.1.20"], self.fingerprint)
        second = policy_for("second", ["192.168.1.20", "careqflow.local"], self.fingerprint)
        changed_host = policy_for("changed-host", ["other.example"], self.fingerprint)
        self.assertEqual(first, second)
        self.assertNotEqual(first, changed_host)
        certificate, _ = make_certificate()
        self.ca_path.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
        changed_root = policy_for(
            "changed-root",
            ["careqflow.local", "192.168.1.20"],
            certificate.fingerprint(hashes.SHA256()).hex(),
        )
        self.assertNotEqual(first, changed_root)

    def test_rejects_repository_output_and_invalid_input_without_creating_directory(self):
        with self.assertRaises(ValueError):
            trust.prepare_overlay(
                self.ca_path,
                self.fingerprint,
                ["careqflow.local"],
                trust._REPOSITORY / "generated-trust",
            )
        output = self.directory / "resources"
        with self.assertRaises(ValueError):
            trust.prepare_overlay(self.ca_path, "0" * 64, ["careqflow.local"], output)
        self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
