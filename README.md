# CareQFlow

**Human-led. Evidence-driven. Deterministic by design.**

CareQFlow is a local-first, self-hosted application for utilization review and prior authorization management. Healthcare teams use it to track payer decisions, review clinical assessments and manage follow-up work and deadlines.

[Features](#features) · [Installation](#installation) · [Demo data](#demo-data) · [Documentation](#documentation) · [License](#license)

## Features

- Track initial and continued-stay authorizations, levels of care, review dates and timeline events.
- Manage denials, peer-to-peer reviews, appeals and retro authorizations with decision history and denial analytics.
- Review clinical assessments, PDF attachments and locally extracted intake fields before saving.
- Organize work with dashboards, filters, Calendar, personal notes and reminders.
- Standardize facility and payer names with Admin review alerts and registered options.
- Manage Admin, UR and Read Only access, guided walkthroughs, MFA and session controls.
- Protect stored data with SQLCipher, selected field-level encryption, encrypted backups and tamper-evident audit records.

## Installation

Obtain the appropriate versioned package from [GitHub Releases](https://github.com/BlessedCow/CareQFlow/releases). Use the assets and checksums from the same release.

| Platform | Installation | Guide |
| --- | --- | --- |
| Windows | Run `CareQFlow-Setup-<version>.exe` as an administrator. | [Windows deployment](docs/deployment/windows.md) |
| Ubuntu / Debian desktop | Install the matching graphical setup `.deb` with APT, then launch **CareQFlow Setup**. | [Linux graphical installer](docs/deployment/linux.md#graphical-installer-for-ubuntu-and-debian) |
| Ubuntu / Debian server | Extract the Linux release archive and run its installation wrapper. | [Linux deployment](docs/deployment/linux.md) |
| Android | Connect the Android client to an existing HTTPS CareQFlow host. | [Android client](deployment/android/README.md) |

For example, on a supported Linux desktop, from the directory containing the downloaded setup package:

```bash
sudo apt install ./CareQFlow-Setup-GUI_<version>_amd64.deb
careqflow-setup
```

Choose the appropriate network access mode in setup. Create the first Admin account, open the installed HTTPS application (normally `https://careqflow.local` on the host), and complete organization governance attestation after signing in.

> [!IMPORTANT]
> Verify release artifacts using the published checksums and deployment guidance. Keep encryption keys and recovery copies protected. CareQFlow is intended for private, controlled deployment, not unrestricted public internet exposure.

## Demo data

To explore workflows without real patient data, configure an isolated development instance using the [local development guide](docs/development/local-development.md). With its backend environment active, run:

```powershell
python backend/scripts/seed_dev_auths.py --count 100 --seed 42
```

The Faker-based utility creates synthetic authorization records for development and demonstration. It uses the configured database and appends records; the count is a maximum, not a database reset.

> [!WARNING]
> Confirm the configured database is disposable and contains no production data before seeding. Never use synthetic records in a live clinical workflow.

## Documentation

| Topic | Guide |
| --- | --- |
| Getting started and operations | [Documentation index](docs/README.md) |
| Authorization workflows | [Authorization guide](docs/workflows/authorization-workflow.md) · [PDF intake](docs/workflows/pdf-intake.md) |
| Accounts and administration | [Users and security](docs/administration/users-and-security.md) · [Notes and alerts](docs/workflows/notes-and-alerts.md) |
| Maintenance | [Backups and recovery](docs/workflows/backup-and-recovery.md) · [Upgrades](docs/operations/upgrades.md) |
| Technical details | [Architecture](ARCHITECTURE.md) · [Security policy](SECURITY.md) |
| Development | [Local development](docs/development/local-development.md) · [Contributing](CONTRIBUTING.md) · [Roadmap](ROADMAP.md) |

> [!NOTE]
> CareQFlow is an administrative workflow tool, not a clinical decision system. Its security controls and governance attestation do not establish HIPAA compliance. See the [disclaimer](DISCLAIMER.md) and [security policy](SECURITY.md) before use with sensitive information.

## License

CareQFlow releases from 0.5.0 expressly distributed under the Business Source License 1.1 are source-available. Non-production use is permitted under the applicable terms; production use while the BSL applies requires a separate commercial license. CareQueue releases through 0.4.x retain their original MIT license. Each BSL release changes to GPL-3.0-or-later four years after its first public distribution.

See [LICENSE](LICENSE) and [licensing guidance](docs/licensing.md) for the applicable terms.
