# CareQFlow Documentation

[Installation](#installation) · [Workflows](#workflows) · [Administration](#administration) · [Operations](#operations) · [Development](#development) · [Security and licensing](#security-and-licensing)

Start with the [project README](../README.md) for an overview and installation options.

## Installation

| Guide | Purpose |
| --- | --- |
| [Windows](deployment/windows.md) | Packaged setup, services, HTTPS and client onboarding |
| [Linux](deployment/linux.md) | Ubuntu/Debian setup, graphical launcher, command-line installation and services |
| [Android](../deployment/android/README.md) | HTTPS client configuration and build |

## Workflows

- [Authorization workflow](workflows/authorization-workflow.md): records, reviews, decisions, follow-ups and history.
- [PDF intake](workflows/pdf-intake.md): local extraction and confirmation of candidate fields.
- [Notes and alerts](workflows/notes-and-alerts.md): personal reminders and Admin registered-name reviews.
- [Backup and recovery](workflows/backup-and-recovery.md): restore points, verification, staging and activation.

## Administration

- [Users and security](administration/users-and-security.md): roles, governance, MFA and sessions.
- [Registered options](administration/registered-options.md): facilities, insurers, portals and name reviews.
- [Audit log](administration/audit-log.md): audit events, filtering and integrity verification.

## Operations

- [Health checks](operations/health-checks.md): services, HTTPS, liveness and readiness.
- [Upgrades, repair and rollback](operations/upgrades.md): release validation and recovery procedures.
- [Troubleshooting](troubleshooting/index.md): symptom-based guidance.

## Development

- [Local development](development/local-development.md): environment, synthetic data and tests.
- [Command reference](development/command-reference.md): development, packaging and maintenance commands.
- [Database migrations](development/database-migrations.md): migration design, registration and validation.
- [Architecture](../ARCHITECTURE.md) and [contributing](../CONTRIBUTING.md).

## Security and licensing

- [Security policy](../SECURITY.md) and [threat model](security/threat-model-and-risk-register.md).
- [Encryption key lifecycle](security/encryption-key-lifecycle.md).
- [Disclaimer](../DISCLAIMER.md), [licensing guide](licensing.md) and [license terms](../LICENSE).

> [!IMPORTANT]
> Documentation and demonstrations must use synthetic data. Do not publish patient information, credentials, keys, private environment configuration or local database files. Verify commands against the current source and validate the actual release on its target platform.
