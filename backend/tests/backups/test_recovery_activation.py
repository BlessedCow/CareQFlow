from __future__ import annotations

import errno
import os
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest

from authstatus_api.backups.recovery_activation import (
    RECOVERY_CONFIRMATION_PHRASE,
    RecoveryActivationError,
    activate_staged_database_recovery,
    create_verified_active_database_backup,
    find_database_sidecars,
    format_recovery_activation_plan,
    prepare_recovery_activation,
    require_recovery_activation_confirmation,
    require_same_filesystem,
    resolve_recovery_activation_paths,
    validate_active_database,
    verify_api_port_available,
    verify_exclusive_database_access,
    verify_managed_service_stopped,
)
from authstatus_api.backups.service import (
    BackupError,
    create_encrypted_database_backup,
    stage_encrypted_database_recovery,
    verify_encrypted_database_backup,
)
from authstatus_api.crypto import generate_encryption_key
from authstatus_api.database_encryption.sqlcipher_probe import (
    apply_sqlcipher_key,
    import_sqlcipher,
)
from authstatus_api.persistence.schema import init_db
from authstatus_api.settings import get_settings


def _open_sqlcipher_database(database_path: Path):
    sqlcipher3 = import_sqlcipher()
    conn = sqlcipher3.connect(str(database_path))
    apply_sqlcipher_key(
        conn,
        get_settings().sqlcipher_key.strip(),
    )
    return conn


@pytest.fixture(autouse=True)
def configure_recovery_activation_settings(
    tmp_path,
    monkeypatch,
):
    monkeypatch.setenv(
        "AUTHSTATUS_DATABASE_PATH",
        str(tmp_path / "auth_tracker.db"),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_BACKUP_DIRECTORY",
        str(tmp_path / "backups"),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_RESTORE_DIRECTORY",
        str(tmp_path / "restores"),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_BACKUP_ENCRYPTION_KEY",
        generate_encryption_key(),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_SQLCIPHER_KEY",
        "careqflow-recovery-test-sqlcipher-key",
    )
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def create_staged_recovery(tmp_path):
    database_path = tmp_path / "auth_tracker.db"
    backup_directory = tmp_path / "backups"
    restore_directory = tmp_path / "restores"

    init_db()

    backup_path = create_encrypted_database_backup(
        database_path=database_path,
        backup_directory=backup_directory,
    )

    recovery_info = stage_encrypted_database_recovery(
        filename=backup_path.name,
        backup_directory=backup_directory,
        restore_directory=restore_directory,
    )

    return database_path, restore_directory, recovery_info


def test_resolve_recovery_activation_paths_returns_safe_paths(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)

    paths = resolve_recovery_activation_paths(
        database_path=database_path,
        restore_directory=restore_directory,
    )

    assert paths["active_database"] == database_path.resolve()
    assert (
        paths["staged_database"]
        == (restore_directory / recovery_info["staged_filename"]).resolve()
    )
    assert (
        paths["rollback_database"]
        == (tmp_path / "auth_tracker.pre_recovery.db").resolve()
    )


def test_resolve_recovery_activation_paths_requires_pending_recovery(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    database_path.write_bytes(b"database")

    with pytest.raises(
        RecoveryActivationError,
        match="No database recovery is currently staged",
    ):
        resolve_recovery_activation_paths(
            database_path=database_path,
            restore_directory=tmp_path / "restores",
        )


def test_resolve_recovery_activation_paths_rejects_existing_rollback(
    tmp_path,
):
    database_path, restore_directory, _ = create_staged_recovery(tmp_path)

    rollback_path = tmp_path / "auth_tracker.pre_recovery.db"
    rollback_path.write_bytes(b"existing rollback")

    with pytest.raises(
        RecoveryActivationError,
        match="rollback database already exists",
    ):
        resolve_recovery_activation_paths(
            database_path=database_path,
            restore_directory=restore_directory,
        )


def test_create_verified_active_database_backup_returns_verified_backup(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    backup_directory = tmp_path / "backups"

    init_db()

    with patch(
        "authstatus_api.backups.recovery_activation."
        "verify_encrypted_database_backup",
        wraps=verify_encrypted_database_backup,
    ) as mocked_verify:
        backup_path = create_verified_active_database_backup(
            database_path=database_path,
            backup_directory=backup_directory,
        )

    assert backup_path.exists()
    assert backup_path.is_file()
    assert backup_path.parent == backup_directory.resolve()
    assert backup_path.name.endswith(".db.enc")
    mocked_verify.assert_called_once_with(
        backup_path=backup_path,
    )


def test_create_verified_active_database_backup_wraps_creation_failure(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    backup_directory = tmp_path / "backups"

    database_path.write_bytes(b"database")

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "create_encrypted_database_backup",
            side_effect=BackupError("creation failed"),
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_encrypted_database_backup",
        ) as mocked_verify,
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Unable to create and verify",
        ):
            create_verified_active_database_backup(
                database_path=database_path,
                backup_directory=backup_directory,
            )

    mocked_verify.assert_not_called()


def test_create_verified_active_database_backup_removes_unverified_backup(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    backup_directory = tmp_path / "backups"
    backup_path = backup_directory / "auth_tracker_safety.db.enc"

    database_path.write_bytes(b"database")
    backup_directory.mkdir()
    backup_path.write_bytes(b"invalid encrypted backup")

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "create_encrypted_database_backup",
            return_value=backup_path,
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_encrypted_database_backup",
            side_effect=BackupError("verification failed"),
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Unable to create and verify",
        ):
            create_verified_active_database_backup(
                database_path=database_path,
                backup_directory=backup_directory,
            )

    assert not backup_path.exists()


def test_prepare_recovery_activation_returns_complete_plan(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    staged_database = tmp_path / "restores" / "staged.db"
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    wal_path = Path(f"{database_path.resolve()}-wal")

    resolved_paths = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "resolve_recovery_activation_paths",
            return_value=resolved_paths,
        ) as mocked_resolve,
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ) as mocked_service_check,
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ) as mocked_port_check,
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ) as mocked_database_check,
        patch(
            "authstatus_api.backups.recovery_activation." "find_database_sidecars",
            return_value=[wal_path],
        ) as mocked_sidecar_check,
        patch(
            "authstatus_api.backups.recovery_activation."
            "create_verified_active_database_backup",
            return_value=safety_backup,
        ) as mocked_backup,
    ):
        plan = prepare_recovery_activation(
            database_path=database_path,
            backup_directory=tmp_path / "backups",
            restore_directory=tmp_path / "restores",
            service_name="CareQueue",
            api_host="127.0.0.1",
            api_port=8000,
        )

    assert plan == {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup,
        "sidecars": [wal_path],
        "service_name": "CareQueue",
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    mocked_resolve.assert_called_once_with(
        database_path=database_path,
        restore_directory=tmp_path / "restores",
    )
    mocked_service_check.assert_called_once_with(
        service_name="CareQueue",
    )
    mocked_port_check.assert_called_once_with(
        host="127.0.0.1",
        port=8000,
    )
    mocked_database_check.assert_called_once_with()
    mocked_sidecar_check.assert_called_once_with(
        database_path.resolve(),
    )
    mocked_backup.assert_called_once_with(
        database_path=database_path.resolve(),
        backup_directory=tmp_path / "backups",
    )


def test_prepare_recovery_activation_does_not_create_backup_when_port_is_in_use(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"

    resolved_paths = {
        "active_database": database_path.resolve(),
        "staged_database": (tmp_path / "restores" / "staged.db").resolve(),
        "rollback_database": (tmp_path / "auth_tracker.pre_recovery.db").resolve(),
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "resolve_recovery_activation_paths",
            return_value=resolved_paths,
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
            side_effect=RecoveryActivationError("port 8000 is still in use"),
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "create_verified_active_database_backup",
        ) as mocked_backup,
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="port 8000 is still in use",
        ):
            prepare_recovery_activation(
                database_path=database_path,
            )

    mocked_backup.assert_not_called()


def test_prepare_recovery_activation_does_not_create_backup_when_database_is_locked(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"

    resolved_paths = {
        "active_database": database_path.resolve(),
        "staged_database": (tmp_path / "restores" / "staged.db").resolve(),
        "rollback_database": (tmp_path / "auth_tracker.pre_recovery.db").resolve(),
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "resolve_recovery_activation_paths",
            return_value=resolved_paths,
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
            side_effect=RecoveryActivationError("database is locked or in use"),
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "create_verified_active_database_backup",
        ) as mocked_backup,
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="database is locked or in use",
        ):
            prepare_recovery_activation(
                database_path=database_path,
            )

    mocked_backup.assert_not_called()


def test_format_recovery_activation_plan_displays_paths_and_sidecars(
    tmp_path,
):
    active_database = tmp_path / "auth_tracker.db"
    staged_database = tmp_path / "restores" / "staged.db"
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    wal_path = Path(f"{active_database}-wal")

    output = format_recovery_activation_plan(
        {
            "active_database": active_database,
            "staged_database": staged_database,
            "rollback_database": rollback_database,
            "safety_backup": safety_backup,
            "sidecars": [wal_path],
            "service_name": "CareQueue",
            "api_host": "127.0.0.1",
            "api_port": 8000,
        }
    )

    assert str(active_database) in output
    assert str(staged_database) in output
    assert str(rollback_database) in output
    assert str(safety_backup) in output
    assert str(wal_path) in output
    assert "CareQueue" in output
    assert "127.0.0.1:8000" in output
    assert "No database files have been replaced." in output


def test_format_recovery_activation_plan_reports_no_sidecars(
    tmp_path,
):
    output = format_recovery_activation_plan(
        {
            "active_database": tmp_path / "auth_tracker.db",
            "staged_database": tmp_path / "restores" / "staged.db",
            "rollback_database": (tmp_path / "auth_tracker.pre_recovery.db"),
            "safety_backup": tmp_path / "backups" / "safety.db.enc",
            "sidecars": [],
            "service_name": None,
            "api_host": "127.0.0.1",
            "api_port": 8000,
        }
    )

    assert "None detected" in output
    assert "Managed service:  Not configured" in output


def test_require_recovery_activation_confirmation_accepts_exact_phrase():
    require_recovery_activation_confirmation(RECOVERY_CONFIRMATION_PHRASE)


@pytest.mark.parametrize(
    "confirmation",
    [
        "",
        "yes",
        "activate recovery",
        " ACTIVATE RECOVERY",
        "ACTIVATE RECOVERY ",
    ],
)
def test_require_recovery_activation_confirmation_rejects_mismatch(
    confirmation,
):
    with pytest.raises(
        RecoveryActivationError,
        match="confirmation phrase did not match exactly",
    ):
        require_recovery_activation_confirmation(confirmation)


def test_validate_active_database_accepts_valid_database():
    init_db()

    validate_active_database()


def test_validate_active_database_rejects_corrupt_database(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    database_path.write_bytes(b"not a sqlite database")

    with pytest.raises(
        RecoveryActivationError,
        match="Unable to open and validate the activated database",
    ):
        validate_active_database()


def test_validate_active_database_rejects_missing_required_tables(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"

    with _open_sqlcipher_database(database_path) as conn:
        conn.execute("""
            CREATE TABLE unrelated_table (
                id INTEGER PRIMARY KEY
            )
            """)

    with pytest.raises(
        RecoveryActivationError,
        match="missing required CareQFlow tables",
    ):
        validate_active_database()


def test_activate_staged_database_recovery_completes_atomic_cutover(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    original_database_bytes = database_path.read_bytes()
    staged_database_bytes = staged_database.read_bytes()

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
    ):
        result = activate_staged_database_recovery(
            plan=plan,
            confirmation=RECOVERY_CONFIRMATION_PHRASE,
        )

    assert database_path.read_bytes() == staged_database_bytes
    assert rollback_database.read_bytes() == original_database_bytes
    assert not staged_database.exists()
    assert not (restore_directory / "pending_recovery.json").exists()
    assert result == {
        "active_database": database_path.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
    }


def test_activate_staged_database_recovery_rechecks_confirmation(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    staged_database = tmp_path / "restores" / "staged.db"
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"

    plan = {
        "active_database": database_path,
        "staged_database": staged_database,
        "rollback_database": rollback_database,
        "safety_backup": safety_backup,
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with pytest.raises(
        RecoveryActivationError,
        match="confirmation phrase did not match exactly",
    ):
        activate_staged_database_recovery(
            plan=plan,
            confirmation="yes",
        )


def test_activate_staged_database_recovery_rejects_sidecars(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    wal_path = Path(f"{database_path.resolve()}-wal")
    wal_path.write_bytes(b"wal")

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [wal_path],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="sidecar files are still present",
        ):
            activate_staged_database_recovery(
                plan=plan,
                confirmation=RECOVERY_CONFIRMATION_PHRASE,
            )

    assert database_path.exists()
    assert staged_database.exists()
    assert not rollback_database.exists()
    assert wal_path.exists()


def test_activate_staged_database_recovery_restores_original_when_validation_fails(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    original_database_bytes = database_path.read_bytes()
    staged_database_bytes = staged_database.read_bytes()

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "validate_active_database",
            side_effect=RecoveryActivationError("validation failed"),
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="original database was restored",
        ):
            activate_staged_database_recovery(
                plan=plan,
                confirmation=RECOVERY_CONFIRMATION_PHRASE,
            )

    assert database_path.read_bytes() == original_database_bytes
    assert staged_database.read_bytes() == staged_database_bytes
    assert not rollback_database.exists()
    assert (restore_directory / "pending_recovery.json").exists()


def test_activate_staged_database_recovery_restores_original_when_staged_move_fails(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    original_database_bytes = database_path.read_bytes()
    real_replace = os.replace

    def fail_staged_move(
        source,
        destination,
    ):
        if Path(source).resolve() == staged_database.resolve():
            raise OSError("staged move failed")

        return real_replace(
            source,
            destination,
        )

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.os.replace",
            side_effect=fail_staged_move,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="original database was restored",
        ):
            activate_staged_database_recovery(
                plan=plan,
                confirmation=RECOVERY_CONFIRMATION_PHRASE,
            )

    assert database_path.read_bytes() == original_database_bytes
    assert staged_database.exists()
    assert not rollback_database.exists()


def test_activate_staged_database_recovery_rejects_changed_staging(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": (restore_directory / "different.restored.db").resolve(),
        "rollback_database": (tmp_path / "auth_tracker.pre_recovery.db").resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with pytest.raises(
        RecoveryActivationError,
        match="staged recovery changed after preflight",
    ):
        activate_staged_database_recovery(
            plan=plan,
            confirmation=RECOVERY_CONFIRMATION_PHRASE,
        )

    assert database_path.exists()
    assert staged_database.exists()


def test_activate_staged_database_recovery_leaves_files_unchanged_when_active_move_fails(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    original_database_bytes = database_path.read_bytes()
    staged_database_bytes = staged_database.read_bytes()

    real_replace = os.replace

    def fail_active_move(
        source,
        destination,
    ):
        if Path(source).resolve() == database_path.resolve():
            raise OSError("active move failed")

        return real_replace(source, destination)

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.os.replace",
            side_effect=fail_active_move,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="No recovery database was activated",
        ):
            activate_staged_database_recovery(
                plan=plan,
                confirmation=RECOVERY_CONFIRMATION_PHRASE,
            )

    assert database_path.read_bytes() == original_database_bytes
    assert staged_database.read_bytes() == staged_database_bytes
    assert not rollback_database.exists()
    assert (restore_directory / "pending_recovery.json").exists()


def test_activate_staged_database_recovery_restores_original_when_manifest_removal_fails(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    manifest_path = restore_directory / "pending_recovery.json"

    safety_backup.write_bytes(b"verified backup")

    original_database_bytes = database_path.read_bytes()
    staged_database_bytes = staged_database.read_bytes()

    real_unlink = Path.unlink

    def fail_manifest_unlink(
        path,
        *args,
        **kwargs,
    ):
        if path.resolve() == manifest_path.resolve():
            raise PermissionError("manifest removal denied")

        return real_unlink(path, *args, **kwargs)

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.Path.unlink",
            side_effect=fail_manifest_unlink,
            autospec=True,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="could not be finalized",
        ):
            activate_staged_database_recovery(
                plan=plan,
                confirmation=RECOVERY_CONFIRMATION_PHRASE,
            )

    assert database_path.read_bytes() == original_database_bytes
    assert staged_database.read_bytes() == staged_database_bytes
    assert not rollback_database.exists()
    assert manifest_path.exists()


def test_activate_staged_database_recovery_rejects_missing_safety_backup(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    missing_safety_backup = tmp_path / "backups" / "missing.db.enc"

    original_database_bytes = database_path.read_bytes()
    staged_database_bytes = staged_database.read_bytes()

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": missing_safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with pytest.raises(
        RecoveryActivationError,
        match="verified safety backup no longer exists",
    ):
        activate_staged_database_recovery(
            plan=plan,
            confirmation=RECOVERY_CONFIRMATION_PHRASE,
        )

    assert database_path.read_bytes() == original_database_bytes
    assert staged_database.read_bytes() == staged_database_bytes
    assert not rollback_database.exists()


def test_activate_staged_database_recovery_reports_failed_original_restore(
    tmp_path,
):
    database_path, restore_directory, recovery_info = create_staged_recovery(tmp_path)
    staged_database = restore_directory / recovery_info["staged_filename"]
    rollback_database = tmp_path / "auth_tracker.pre_recovery.db"
    safety_backup = tmp_path / "backups" / "safety.db.enc"
    safety_backup.write_bytes(b"verified backup")

    real_replace = os.replace

    def fail_staged_and_rollback_moves(
        source,
        destination,
    ):
        source_path = Path(source).resolve()
        destination_path = Path(destination).resolve()

        if source_path == staged_database.resolve():
            raise OSError("staged activation failed")

        if (
            source_path == rollback_database.resolve()
            and destination_path == database_path.resolve()
        ):
            raise OSError("rollback restoration failed")

        return real_replace(source, destination)

    plan = {
        "active_database": database_path.resolve(),
        "staged_database": staged_database.resolve(),
        "rollback_database": rollback_database.resolve(),
        "safety_backup": safety_backup.resolve(),
        "sidecars": [],
        "service_name": None,
        "api_host": "127.0.0.1",
        "api_port": 8000,
    }

    with (
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_managed_service_stopped",
        ),
        patch(
            "authstatus_api.backups.recovery_activation." "verify_api_port_available",
        ),
        patch(
            "authstatus_api.backups.recovery_activation."
            "verify_exclusive_database_access",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.os.replace",
            side_effect=fail_staged_and_rollback_moves,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Use the verified encrypted safety backup",
        ):
            activate_staged_database_recovery(
                plan=plan,
                confirmation=RECOVERY_CONFIRMATION_PHRASE,
            )

    assert not database_path.exists()
    assert rollback_database.exists()
    assert staged_database.exists()
    assert safety_backup.exists()


def test_require_same_filesystem_accepts_matching_filesystems(
    tmp_path,
):
    first_path = tmp_path / "first.db"
    second_path = tmp_path / "second.db"

    first_path.touch()

    require_same_filesystem(
        first_path,
        second_path,
    )


def test_require_same_filesystem_rejects_different_filesystems(
    tmp_path,
):
    first_path = tmp_path / "first.db"
    second_path = tmp_path / "second.db"

    with patch(
        "authstatus_api.backups.recovery_activation._filesystem_identity",
        side_effect=[
            ("device", 1),
            ("device", 2),
        ],
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="not on the same filesystem",
        ):
            require_same_filesystem(
                first_path,
                second_path,
            )


def test_find_database_sidecars_reports_existing_files(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    database_path.touch()

    wal_path = Path(f"{database_path.resolve()}-wal")
    shm_path = Path(f"{database_path.resolve()}-shm")

    wal_path.write_bytes(b"wal")
    shm_path.write_bytes(b"shm")

    assert find_database_sidecars(database_path) == [
        wal_path,
        shm_path,
    ]


def test_find_database_sidecars_does_not_modify_files(
    tmp_path,
):
    database_path = tmp_path / "auth_tracker.db"
    database_path.touch()

    journal_path = Path(f"{database_path.resolve()}-journal")
    journal_path.write_bytes(b"journal state")

    sidecars = find_database_sidecars(database_path)

    assert sidecars == [journal_path]
    assert journal_path.read_bytes() == b"journal state"


def test_verify_exclusive_database_access_accepts_idle_database():
    init_db()

    verify_exclusive_database_access()


def test_verify_exclusive_database_access_rejects_locked_database():
    init_db()

    settings = get_settings()
    database_path = Path(settings.database_path).resolve()

    locking_connection = _open_sqlcipher_database(database_path)

    try:
        locking_connection.execute("BEGIN EXCLUSIVE")

        with pytest.raises(
            RecoveryActivationError,
            match="locked or in use",
        ):
            verify_exclusive_database_access()
    finally:
        locking_connection.execute("ROLLBACK")
        locking_connection.close()


def test_verify_api_port_available_accepts_bindable_port():
    with patch(
        "authstatus_api.backups.recovery_activation.socket.socket"
    ) as socket_factory:
        verify_api_port_available(
            host="127.0.0.1",
            port=8000,
        )

    socket_instance = socket_factory.return_value.__enter__.return_value
    socket_instance.bind.assert_called_once_with(
        ("127.0.0.1", 8000),
    )


def test_verify_api_port_available_rejects_listening_port():
    address_in_use = OSError(
        errno.EADDRINUSE,
        "Address already in use",
    )

    with patch(
        "authstatus_api.backups.recovery_activation.socket.socket"
    ) as socket_factory:
        socket_instance = socket_factory.return_value.__enter__.return_value
        socket_instance.bind.side_effect = address_in_use

        with pytest.raises(
            RecoveryActivationError,
            match="port 8000 is still in use",
        ):
            verify_api_port_available(
                host="127.0.0.1",
                port=8000,
            )


def test_verify_api_port_available_handles_windows_address_in_use():
    address_in_use = OSError(
        10048,
        "Only one usage of each socket address is permitted",
    )
    address_in_use.winerror = 10048

    with patch(
        "authstatus_api.backups.recovery_activation.socket.socket"
    ) as socket_factory:
        socket_instance = socket_factory.return_value.__enter__.return_value
        socket_instance.bind.side_effect = address_in_use

        with pytest.raises(
            RecoveryActivationError,
            match="port 8000 is still in use",
        ):
            verify_api_port_available(
                host="127.0.0.1",
                port=8000,
            )


@pytest.mark.parametrize(
    "port",
    [
        0,
        65536,
    ],
)
def test_verify_api_port_available_rejects_invalid_port(
    port,
):
    with pytest.raises(
        RecoveryActivationError,
        match="API port must be between 1 and 65535",
    ):
        verify_api_port_available(
            port=port,
        )


def test_verify_api_port_available_wraps_unexpected_socket_failure():
    unexpected_error = OSError(
        errno.EACCES,
        "Permission denied",
    )

    with patch(
        "authstatus_api.backups.recovery_activation.socket.socket"
    ) as socket_factory:
        socket_instance = socket_factory.return_value.__enter__.return_value
        socket_instance.bind.side_effect = unexpected_error

        with pytest.raises(
            RecoveryActivationError,
            match=(
                "Unable to determine whether the CareQFlow API " "port is available"
            ),
        ):
            verify_api_port_available(
                host="127.0.0.1",
                port=8000,
            )


def test_verify_managed_service_stopped_skips_when_not_configured():
    with patch(
        "authstatus_api.backups.recovery_activation.subprocess.run"
    ) as mocked_run:
        verify_managed_service_stopped(
            service_name=None,
        )

    mocked_run.assert_not_called()


@pytest.mark.parametrize(
    "service_name",
    [
        "-CareQueue",
        "--unit=carequeue.service",
        "/CareQueue",
    ],
)
def test_verify_managed_service_rejects_option_like_name(
    service_name,
):
    with patch(
        "authstatus_api.backups.recovery_activation.subprocess.run"
    ) as mocked_run:
        with pytest.raises(
            RecoveryActivationError,
            match="must not begin with an option prefix",
        ):
            verify_managed_service_stopped(
                service_name=service_name,
            )

    mocked_run.assert_not_called()


@pytest.mark.parametrize(
    "service_name",
    [
        "CareQueue\x00Service",
        "CareQueue\nService",
        "CareQueue\rService",
    ],
)
def test_verify_managed_service_rejects_control_characters(
    service_name,
):
    with patch(
        "authstatus_api.backups.recovery_activation.subprocess.run"
    ) as mocked_run:
        with pytest.raises(
            RecoveryActivationError,
            match="contains invalid characters",
        ):
            verify_managed_service_stopped(
                service_name=service_name,
            )

    mocked_run.assert_not_called()


def test_verify_windows_service_stopped():
    result = subprocess.CompletedProcess(
        args=["sc.exe", "query", "CareQueue"],
        returncode=0,
        stdout=(
            "SERVICE_NAME: CareQueue\n" "        STATE              : 1  STOPPED\n"
        ),
        stderr="",
    )

    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Windows",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            return_value=result,
        ),
    ):
        verify_managed_service_stopped(
            service_name="CareQueue",
        )


def test_verify_managed_service_wraps_service_manager_launch_failure():
    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Windows",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            side_effect=OSError("service manager unavailable"),
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Unable to verify the managed CareQFlow service status",
        ):
            verify_managed_service_stopped(
                service_name="CareQueue",
            )


def test_verify_managed_service_wraps_service_manager_timeout():
    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Windows",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            side_effect=subprocess.TimeoutExpired(
                cmd=["sc.exe", "query", "CareQueue"],
                timeout=10,
            ),
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Unable to verify the managed CareQFlow service status",
        ):
            verify_managed_service_stopped(
                service_name="CareQueue",
            )


def test_verify_windows_service_rejects_unverifiable_status():
    result = subprocess.CompletedProcess(
        args=["sc.exe", "query", "CareQueue"],
        returncode=0,
        stdout="SERVICE_NAME: CareQueue\n",
        stderr="",
    )

    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Windows",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            return_value=result,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Unable to verify the managed CareQFlow service status",
        ):
            verify_managed_service_stopped(
                service_name="CareQueue",
            )


def test_verify_linux_service_rejects_unknown_service():
    result = subprocess.CompletedProcess(
        args=[
            "systemctl",
            "is-active",
            "carequeue.service",
        ],
        returncode=4,
        stdout="unknown\n",
        stderr="Unit carequeue.service could not be found.\n",
    )

    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Linux",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            return_value=result,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Unable to verify the managed CareQFlow service status",
        ):
            verify_managed_service_stopped(
                service_name="carequeue.service",
            )


def test_verify_managed_service_rejects_unsupported_operating_system():
    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Darwin",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
        ) as mocked_run,
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="Managed service verification is not supported",
        ):
            verify_managed_service_stopped(
                service_name="CareQueue",
            )

    mocked_run.assert_not_called()


def test_verify_windows_service_rejects_running_service():
    result = subprocess.CompletedProcess(
        args=["sc.exe", "query", "CareQueue"],
        returncode=0,
        stdout=(
            "SERVICE_NAME: CareQueue\n" "        STATE              : 4  RUNNING\n"
        ),
        stderr="",
    )

    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Windows",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            return_value=result,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="service is not stopped",
        ):
            verify_managed_service_stopped(
                service_name="CareQueue",
            )


def test_verify_linux_service_accepts_inactive_service():
    result = subprocess.CompletedProcess(
        args=[
            "systemctl",
            "is-active",
            "carequeue.service",
        ],
        returncode=3,
        stdout="inactive\n",
        stderr="",
    )

    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Linux",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            return_value=result,
        ),
    ):
        verify_managed_service_stopped(
            service_name="carequeue.service",
        )


def test_verify_linux_service_rejects_active_service():
    result = subprocess.CompletedProcess(
        args=[
            "systemctl",
            "is-active",
            "carequeue.service",
        ],
        returncode=0,
        stdout="active\n",
        stderr="",
    )

    with (
        patch(
            "authstatus_api.backups.recovery_activation.platform.system",
            return_value="Linux",
        ),
        patch(
            "authstatus_api.backups.recovery_activation.subprocess.run",
            return_value=result,
        ),
    ):
        with pytest.raises(
            RecoveryActivationError,
            match="service is not stopped",
        ):
            verify_managed_service_stopped(
                service_name="carequeue.service",
            )
