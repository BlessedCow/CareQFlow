"""Generate an external Android resource overlay for an approved deployment CA."""

from __future__ import annotations

import argparse
import hashlib
import ipaddress
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from xml.etree import ElementTree as ET

from cryptography import x509
from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import hashes, serialization

_REPOSITORY = Path(__file__).resolve().parents[3]
_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
_PEM_CERTIFICATE = re.compile(
    rb"-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\r\n]+\s+-----END CERTIFICATE-----"
)


def normalize_host(value: str) -> str:
    """Accept exact ASCII DNS names and canonical IPv4 addresses, not URLs."""
    host = value.lower()
    try:
        address = ipaddress.IPv4Address(host)
    except ipaddress.AddressValueError:
        labels = host.split(".")
        if (
            len(host) > 253
            or not all(_LABEL.fullmatch(label) for label in labels)
            or re.fullmatch(r"(?:[0-9]+|0x[0-9a-f]*)", labels[-1])
        ):
            raise ValueError("Use an exact DNS hostname or canonical IPv4 address.") from None
        return host
    return str(address)


def load_approved_root(path: Path, fingerprint: str) -> bytes:
    """Load exactly one valid self-signed root and verify its DER SHA-256."""
    expected = fingerprint.replace(":", "").lower()
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("Expected SHA-256 fingerprint must contain 64 hexadecimal digits.")

    data = path.read_bytes()
    if len(data) > 65536:
        raise ValueError("CA certificate file is too large.")
    if _PEM_CERTIFICATE.fullmatch(data.strip()):
        cert = x509.load_pem_x509_certificate(data.strip())
    else:
        cert = x509.load_der_x509_certificate(data)
        if cert.public_bytes(serialization.Encoding.DER) != data:
            raise ValueError("Provide exactly one public CA certificate, not a bundle or key.")

    if cert.fingerprint(hashes.SHA256()).hex() != expected:
        raise ValueError("CA fingerprint does not match the approved fingerprint.")
    now = datetime.now(UTC)
    if not cert.not_valid_before_utc <= now < cert.not_valid_after_utc:
        raise ValueError("The CA certificate is not currently valid.")
    try:
        constraints = cert.extensions.get_extension_for_class(x509.BasicConstraints).value
    except x509.ExtensionNotFound as exc:
        raise ValueError("The certificate does not declare CA basic constraints.") from exc
    if not constraints.ca or cert.issuer != cert.subject:
        raise ValueError("Provide the deployment's self-signed root CA, not a server certificate.")
    try:
        usage = cert.extensions.get_extension_for_class(x509.KeyUsage).value
    except x509.ExtensionNotFound:
        usage = None
    if usage is not None and not usage.key_cert_sign:
        raise ValueError("The CA is not authorized to sign certificates.")
    try:
        cert.verify_directly_issued_by(cert)
    except (ValueError, TypeError, InvalidSignature, UnsupportedAlgorithm) as exc:
        raise ValueError("The CA root's self-signature could not be verified.") from exc
    return cert.public_bytes(serialization.Encoding.DER)


def network_config(hosts: list[str]) -> bytes:
    """Keep public PKI as the default and use only the approved root for exact hosts."""
    normalized = sorted({normalize_host(host) for host in hosts})
    if not normalized:
        raise ValueError("At least one approved hostname or IPv4 address is required.")
    root = ET.Element("network-security-config")
    base = ET.SubElement(root, "base-config", cleartextTrafficPermitted="false")
    ET.SubElement(ET.SubElement(base, "trust-anchors"), "certificates", src="system")
    scoped = ET.SubElement(root, "domain-config", cleartextTrafficPermitted="false")
    for host in normalized:
        ET.SubElement(scoped, "domain", includeSubdomains="false").text = host
    ET.SubElement(
        ET.SubElement(scoped, "trust-anchors"),
        "certificates",
        src="@raw/careqflow_deployment_ca",
    )
    ET.indent(root, space="    ")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True) + b"\n"


def prepare_overlay(
    ca_path: Path, fingerprint: str, hosts: list[str], output: Path
) -> Path:
    """Write a new overlay outside the repository; refuse to overwrite existing data."""
    output = output.resolve()
    if output.is_relative_to(_REPOSITORY):
        raise ValueError("Keep deployment trust resources outside the repository.")
    certificate = load_approved_root(ca_path, fingerprint)
    config = network_config(hosts)
    # Include both the approved root and host policy in the browser-state version.
    # Changing either requires fresh local browser state on the next app launch.
    policy_id = "private-v1-" + hashlib.sha256(certificate + config).hexdigest()
    policy = ET.Element("resources")
    ET.SubElement(policy, "string", name="trust_policy_id", translatable="false").text = policy_id
    ET.indent(policy, space="    ")
    files = {
        "xml/network_security_config.xml": config,
        "raw/careqflow_deployment_ca.der": certificate,
        "values/trust_policy.xml": ET.tostring(policy, encoding="utf-8", xml_declaration=True) + b"\n",
    }
    output.mkdir(parents=False, exist_ok=False)
    try:
        for relative, data in files.items():
            destination = output / relative
            destination.parent.mkdir()
            destination.write_bytes(data)
    except OSError:
        # Only remove files created by this invocation, never an existing directory.
        for relative in files:
            (output / relative).unlink(missing_ok=True)
        for relative in ("xml", "raw", "values"):
            directory = output / relative
            if directory.is_dir():
                directory.rmdir()
        output.rmdir()
        raise
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ca", required=True, type=Path, help="Public root CA certificate (PEM or DER)")
    parser.add_argument("--sha256", required=True, help="Independently verified DER SHA-256 fingerprint")
    parser.add_argument(
        "--host", required=True, action="append", help="Exact approved host; repeat as needed"
    )
    parser.add_argument("--output", required=True, type=Path, help="New external resource directory")
    args = parser.parse_args()
    try:
        output = prepare_overlay(args.ca, args.sha256, args.host, args.output)
    except (OSError, ValueError, UnsupportedAlgorithm) as exc:
        print(f"Trust resource generation failed: {exc}", file=sys.stderr)
        return 1
    print(f"Generated deployment trust resources: {output}")
    print("Approved exact hosts: " + ", ".join(sorted({normalize_host(host) for host in args.host})))
    return 0


if __name__ == "__main__":
    sys.exit(main())
