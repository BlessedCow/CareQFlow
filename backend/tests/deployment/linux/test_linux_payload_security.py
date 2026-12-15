from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[4]

LINUX_PACKAGE_BUILDER = (
    PROJECT_ROOT / "deployment" / "linux" / "installer" / "build-payload.ps1"
)


def _read() -> str:
    return LINUX_PACKAGE_BUILDER.read_text(encoding="utf-8")


def test_linux_package_builder_only_copies_linux_deployment():
    content = _read()

    assert '"deployment\\linux"' in content
    assert '"deploymentStagingDirectory"' not in content

    assert ("Join-Path $repositoryRoot " '"deployment"') not in content

    assert ("-Destination $deploymentStagingDirectory") in content


def test_linux_package_builder_does_not_use_tar_for_archive_creation():
    content = _read()

    creation_section = content.split(
        'Write-Host "Creating Linux installer package..."',
        maxsplit=1,
    )[1]

    assert "& tar.exe" not in creation_section
    assert 'tarfile.open(destination, "w:gz")' in creation_section


def test_linux_package_builder_normalizes_archive_permissions():
    content = _read()

    assert "member.mode = 0o755 if member.isdir() else 0o644" in content
    assert "member.uid = 0" in content
    assert "member.gid = 0" in content
    assert 'member.uname = "root"' in content
    assert 'member.gname = "root"' in content


def test_linux_package_builder_rejects_links_and_unsafe_paths():
    content = _read()

    assert "member.issym() or member.islnk()" in content
    assert 'path.is_absolute() or ".." in path.parts' in content
    assert "Unsupported archive entry type" in content


def test_linux_package_builder_verifies_created_archive_modes():
    content = _read()

    assert 'tarfile.open(destination, "r:gz")' in content
    assert "actual_mode = member.mode & 0o777" in content
    assert "actual_mode != expected_mode" in content
    assert "Archive contains a link" in content


LINUX_INSTALLER = PROJECT_ROOT / "deployment" / "linux" / "install-production.sh"


def test_linux_caddy_is_packaged_and_verified_before_installation():
    content = LINUX_INSTALLER.read_text(encoding="utf-8")
    main = content.split("main() {", 1)[1]
    assert main.index("validate_packaged_caddy") < main.index("install_system_dependencies")
    assert 'sha256sum -- "${vendor}/caddy"' in content
    assert 'sha256sum -- "${binary}"' in content
    assert 'chmod 0755 "${binary}"' in content
    assert "apt-get install -y caddy" not in content
    assert "dnf install -y caddy" not in content
    assert "pacman -S --needed --noconfirm caddy" not in content


def test_linux_payload_builds_locked_caddy_and_copies_scan_records():
    content = _read()
    assert '"deployment\\caddy\\build-verified.ps1"' in content
    assert "-Target linux" in content
    assert '"govulncheck.txt"' in content
    assert "Staged Linux Caddy integrity verification failed." in content


def test_linux_caddy_service_uses_packaged_binary():
    unit = (PROJECT_ROOT / "deployment/linux/systemd/carequeue-caddy.service").read_text()
    assert "ExecStart=/opt/carequeue/deployment/linux/vendor/caddy run" in unit
    assert "ExecReload=/opt/carequeue/deployment/linux/vendor/caddy reload" in unit
    assert "/usr/bin/caddy" not in unit


def test_caddy_checksum_is_written_with_lf_on_windows():
    builder = (PROJECT_ROOT / "deployment/caddy/build-verified.ps1").read_text()
    assert '"$hash`n", [System.Text.Encoding]::ASCII' in builder
    assert '"$expectedCaddyHash`n", [System.Text.Encoding]::ASCII' in _read()


def test_packaged_caddy_checksum_accepts_crlf_but_rejects_mismatch(tmp_path):
    bash = shutil.which("bash")
    if sys.platform != "linux" or bash is None or shutil.which("sha256sum") is None:
        pytest.skip("Requires Bash and sha256sum")
    vendor = tmp_path / "deployment/linux/vendor"
    vendor.mkdir(parents=True)
    binary = vendor / "caddy"
    binary.write_bytes(b"test binary")
    manifest = vendor / "sha256.txt"
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    function = LINUX_INSTALLER.read_text().split("validate_packaged_caddy() {", 1)[1]
    function = "validate_packaged_caddy() {" + function.split("\n}", 1)[0] + "\n}"
    script = (
        'SOURCE_DIRECTORY="$1"\nfail() { echo "$1" >&2; exit 1; }\n'
        'uname() { echo x86_64; }\n' + function + "\nvalidate_packaged_caddy"
    )
    for value, valid in (
        (digest + "\n", True),
        (digest + "\r\n", True),
        ("0" * 64 + "\r\n", False),
        (digest + " \r\n", False),
    ):
        manifest.write_bytes(value.encode("ascii"))
        result = subprocess.run(
            [bash, "-c", script, "test", str(tmp_path)], capture_output=True, check=False
        )
        assert (result.returncode == 0) is valid, result.stderr
