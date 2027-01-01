# Backup and Recovery

[Restore points](#restore-points) · [Scheduled backups](#scheduled-backups) · [Staged recovery](#staged-recovery) · [Recovery verification](#recovery-verification)

CareQFlow creates separately encrypted database backups. Restore points include attached PDFs stored in the database. Newly uploaded PDFs are losslessly compressed before field encryption when compression reduces storage size, and downloads restore the original bytes. Existing documents and restore points are not rewritten; already-compressed PDFs may see little change in size. Restore points containing compressed documents require an application version that supports this document encoding. Backup verification and recovery staging do not replace the running database. Activation is a distinct offline maintenance operation.

> [!WARNING]
> Keep the matching backup, SQLCipher and field-encryption keys available through approved recovery procedures. Losing the required keys can make retained data unrecoverable. A backup file alone is not a recovery plan.

## Restore points

In the Admin **System** workspace, use **Restore Points** to create and verify an encrypted backup. Review the backup timestamp, verification result and retention outcome. The configured retention policy protects a minimum number of backups and backups needed for pending recovery.

The development or maintenance script, with the correct environment and database configured, is:

```powershell
python backend/scripts/create_encrypted_backup.py
```

The script creates and verifies the encrypted backup and applies retention. Do not run it against an unintended database.

## Backup resource limit

`AUTHSTATUS_BACKUP_MAX_DATABASE_MIB` defaults to 128 MiB. The limit applies to the
SQLCipher snapshot before encryption and to the decrypted database during recovery.
The encrypted file has a separate derived size limit that accounts for Fernet overhead.
Existing backup container formats are unchanged. Check database and backup sizes before upgrading;
set a suitable explicit limit (1–2048 MiB) if needed, with sufficient available memory
for encryption and verification. A size rejection is a backup failure and must be
investigated; do not disable scheduled backups or delete existing restore points.

## Scheduled backups

Packaged Windows deployments install a scheduled backup task. To run the installed helper manually:

```powershell
& "C:\Program Files\CareQueue\deployment\windows\run-backup.ps1"
```

Packaged Linux deployments use a systemd timer and service:

```bash
sudo systemctl status carequeue-backup.timer
sudo systemctl start carequeue-backup.service
sudo journalctl -u carequeue-backup.service -n 50
```

Review the configured backup destination and confirm that recent files can actually be verified. For deployment-specific details see [Windows](../deployment/windows.md), [Linux](../deployment/linux.md) and [health checks](../operations/health-checks.md).

## Staged recovery

```mermaid
flowchart TD
    A[Select encrypted restore point] --> B[Verify backup]
    B --> C[Stage recovery in Admin System]
    C --> D[Review recovery plan]
    D --> E[Stop application API]
    E --> F[Offline activation with confirmation]
    F --> G[Restart services and verify]
```

1. Select a verified restore point in the Admin System workspace and choose **Stage Recovery**. Confirm the selected file. Staging leaves the active database unchanged.
2. Review the pending recovery record and ensure the required keys, safety-backup storage and rollback storage are available. Cancel an incorrect pending recovery before activation.
3. Schedule maintenance and stop the API service; prevent other processes from opening the active database. The offline activation tool checks service state when a service name is provided and checks that the API socket is not accepting connections.
4. Run the installed `backend/scripts/activate_staged_recovery.py` with the installed Python environment and protected production configuration loaded by an authorized operator. Specify `--service-name CareQueueApi` on Windows or `--service-name carequeue-api.service` on Linux. Use the actual installed paths and API port. Review the printed plan, then enter `ACTIVATE RECOVERY` only when ready.
5. Retain the safety backup and rollback database created by activation. Restart services and perform the checks below.

> [!CAUTION]
> Activation replaces the active database with the staged historical state. Changes made after the selected backup may no longer be present. Never copy a restored database over an active database manually. For failed packaged upgrades, use the supported [rollback procedure](../operations/upgrades.md#rollback), which also restores matching application and service versions.

The separate restore utility can decrypt a backup into the configured safe restore directory for inspection; it does not activate recovery:

```powershell
python backend/scripts/restore_encrypted_backup.py path/to/backup.db.enc
```

## Recovery verification

- Check service status, HTTPS, liveness and readiness.
- Sign in using an authorized account and verify governance, authorization history, documents and audit integrity.
- Confirm backup scheduling and create a new verified restore point when appropriate.
- Record the selected backup, recovery result and validation outcome without exposing secrets or patient information.

> [!TIP]
> Practice recovery on an isolated non-production instance before relying on it during an incident. See the [key lifecycle guide](../security/encryption-key-lifecycle.md) and [upgrade guide](../operations/upgrades.md).
