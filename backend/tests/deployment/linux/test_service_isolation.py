from __future__ import annotations

import io
import os
import shlex
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
LINUX = ROOT / "deployment/linux"


def test_service_identities_and_storage_boundaries():
    proxy = (LINUX / "systemd/carequeue-caddy.service").read_text()
    assert "User=carequeue-caddy\nGroup=carequeue-caddy" in proxy
    assert "InaccessiblePaths=-/etc/carequeue/carequeue.env -/opt/carequeue/backend" in proxy
    for name in ("api", "backup"):
        unit = (LINUX / f"systemd/carequeue-{name}.service").read_text()
        assert "User=carequeue\nGroup=carequeue" in unit
        assert "InaccessiblePaths=-/var/lib/carequeue/caddy" in unit


def test_migration_stops_services_and_preserves_tls_files():
    script = (LINUX / "install-production.sh").read_text()
    main = script[script.index("main() {"):]
    assert main.index("stop_services_for_permission_migration") < main.index("create_directories")
    assert "-type f -links +1" in script
    assert "--no-dereference" in script
    assert 'runuser -u "${CADDY_USER}"' in script


def test_rollback_rejects_shared_identity_before_application_swap():
    script = (LINUX / "installer/invoke-install.sh").read_text()
    stage = script[script.index("stage_verified_rollback_application() {"):]
    assert "isolated-services-required" in stage
    assert "Rollback would restore a shared service identity" in stage


def test_privileged_recovery_storage_and_logs_are_root_only():
    wrapper = (LINUX / "installer/invoke-install.sh").read_text()
    main = wrapper[wrapper.index("main() {"):]
    assert main.index("prepare_privileged_recovery_storage") < main.index(
        "resolve_failed_upgrade_recovery_record"
    )
    assert '-o root -g root -m 0700 "${directory}"' in wrapper
    assert '-o root -g root -m 0700 "${installer_log_directory}"' in wrapper
    assert 'LOG_PATH="$(mktemp ' in wrapper
    assert '-perm /022 -o -links +1' in wrapper


def test_caddy_admin_uses_private_socket_and_backup_can_access_database():
    proxy = (LINUX / "systemd/carequeue-caddy.service").read_text()
    config = (LINUX / "Caddyfile").read_text()
    assert "admin unix//run/carequeue-caddy/admin.sock" in config
    assert "RuntimeDirectory=carequeue-caddy" in proxy
    assert "RuntimeDirectoryMode=0700" in proxy
    backup = (LINUX / "systemd/carequeue-backup.service").read_text()
    assert "ReadWritePaths=/var/lib/carequeue/data /var/lib/carequeue/backups" in backup
    for service in ("api", "backup"):
        unit = (LINUX / f"systemd/carequeue-{service}.service").read_text()
        assert "InaccessiblePaths=-/var/lib/carequeue/recovery -/var/log/carequeue" in unit
        assert "-/run/carequeue-caddy" in unit


def test_rollback_database_operations_run_as_api_with_production_environment():
    script = (LINUX / "installer/invoke-install.sh").read_text()
    for name in ("prepare_failed_upgrade_rollback", "activate_failed_upgrade_rollback"):
        function = script.split(f"{name}() {{", 1)[1].split("\n}", 1)[0]
        assert "systemd-run" in function
        assert "--uid=carequeue --gid=carequeue" in function
        assert "--property=UMask=0077" in function
        assert '--property="EnvironmentFile=${CONFIG_DIRECTORY}/carequeue.env"' in function
    swap = script.split("replace_failed_application_with_rollback_payload() {", 1)[1]
    assert swap.index("systemctl stop carequeue-backup.timer carequeue-backup.service") < (
        swap.index("Moving the failed application aside")
    )


def _source_wrapper(tmp_path: Path) -> str:
    script = (LINUX / "installer/invoke-install.sh").read_text()
    path = tmp_path / "installer-functions.sh"
    path.write_text(script.rsplit('main "$@"', 1)[0])
    return f"source {shlex.quote(str(path))}"


@pytest.mark.skipif(
    sys.platform != "linux" or shutil.which("bash") is None,
    reason="Linux archive extraction tests require Bash.",
)
@pytest.mark.parametrize("kind", ["traversal", "symlink", "hardlink", "setuid", "duplicate"])
def test_rollback_archive_rejects_unsafe_members(tmp_path: Path, kind: str):
    archive = tmp_path / "rollback.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        for directory in ("backend", "frontend", "deployment"):
            info = tarfile.TarInfo(directory)
            info.type = tarfile.DIRTYPE
            tar.addfile(info)
        info = tarfile.TarInfo("backend/payload")
        if kind == "traversal":
            info.name = "../../escape"
        elif kind == "symlink":
            info.type = tarfile.SYMTYPE
            info.linkname = "/etc/passwd"
        elif kind == "hardlink":
            info.type = tarfile.LNKTYPE
            info.linkname = "/etc/passwd"
        elif kind == "setuid":
            info.mode = 0o4755
        tar.addfile(info, io.BytesIO(b""))
        if kind == "duplicate":
            tar.addfile(info, io.BytesIO(b""))
    command = f"""
{_source_wrapper(tmp_path)}
MODE=rollback
DATA_DIRECTORY={shlex.quote(str(tmp_path / 'data'))}
CONFIG_DIRECTORY={shlex.quote(str(tmp_path / 'config'))}
ROLLBACK_APPLICATION_ARCHIVE={shlex.quote(str(archive))}
stage_verified_rollback_application
"""
    result = subprocess.run(["bash", "-c", command], capture_output=True, text=True, check=False)
    assert result.returncode != 0
    assert "Unsafe rollback archive entry" in result.stderr
    assert not list((tmp_path / "data/recovery/application-staging").iterdir())


@pytest.mark.skipif(
    sys.platform != "linux" or not hasattr(os, "geteuid") or os.geteuid() != 0,
    reason="Ownership migration tests require Linux root in an isolated test environment.",
)
@pytest.mark.parametrize("unsafe", [False, True])
def test_recovery_metadata_migration_fails_closed_on_unsafe_files(tmp_path: Path, unsafe: bool):
    data = tmp_path / "data"
    upgrades = data / "recovery/upgrades"
    upgrades.mkdir(parents=True)
    record = upgrades / "upgrade-test.env"
    record.write_text("synthetic metadata\n")
    record.chmod(0o666 if unsafe else 0o600)
    command = f"""
{_source_wrapper(tmp_path)}
MODE=upgrade
DATA_DIRECTORY={shlex.quote(str(data))}
UPGRADE_RECOVERY_DIRECTORY={shlex.quote(str(upgrades))}
UPGRADE_APPLICATION_RECOVERY_DIRECTORY={shlex.quote(str(data / 'recovery/applications'))}
prepare_privileged_recovery_storage
"""
    result = subprocess.run(["bash", "-c", command], capture_output=True, text=True, check=False)
    if unsafe:
        assert result.returncode != 0
        assert "Untrusted existing recovery metadata" in result.stderr
    else:
        assert result.returncode == 0, result.stderr
        for directory in (data / "recovery", upgrades, data / "recovery/applications"):
            assert directory.stat().st_uid == 0
            assert directory.stat().st_mode & 0o777 == 0o700


def test_runtime_verifier_is_packaged_and_read_only():
    verifier = (LINUX / "verify-runtime-security.sh").read_text()
    builder = (LINUX / "installer/build-payload.ps1").read_text()
    assert "deployment\\linux\\verify-runtime-security.sh" in builder
    assert "identity_matches carequeue-api.service" in verifier
    assert "identity_matches carequeue-caddy.service" in verifier
    assert "verify_binary" in verifier
    assert "--unix-socket" in verifier
    assert "cannot_access" in verifier
    assert "systemctl restart" not in verifier
    assert "systemctl stop" not in verifier
    assert "systemctl start" not in verifier
    assert "chmod " not in verifier
    assert "chown " not in verifier
