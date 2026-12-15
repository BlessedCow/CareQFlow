# Linux Deployment

<details>
<summary>On this page</summary>

- [Current Status](#current-status)
- [Graphical installer for Ubuntu and Debian](#graphical-installer-for-ubuntu-and-debian)
- [Architecture](#architecture)
- [Default Filesystem Layout](#default-filesystem-layout)
- [Service Account](#service-account)
- [Build the Linux Release Archive](#build-the-linux-release-archive)
- [Install the Release Package](#install-the-release-package)
- [Supported Linux Distributions](#supported-linux-distributions)
- [What the Installer Does](#what-the-installer-does)
- [Network Access Modes and Application Origin](#network-access-modes-and-application-origin)
- [Production Environment File](#production-environment-file)
- [Environment File Permissions](#environment-file-permissions)
- [Upgrade and Repair Configuration Preservation](#upgrade-and-repair-configuration-preservation)
- [Database Encryption](#database-encryption)
- [CareQFlow API Service](#careqflow-api-service)
- [CareQFlow Caddy Service](#careqflow-caddy-service)
- [Caddy Configuration](#caddy-configuration)
- [Local Hostname](#local-hostname)
- [Certificate Trust](#certificate-trust)
- [Health Checks](#health-checks)
- [First-Time Admin Setup](#first-time-admin-setup)
- [Governance Attestation](#governance-attestation)
- [Browser Smoke Test](#browser-smoke-test)
- [Encrypted Backup Service](#encrypted-backup-service)
- [Backup Timer](#backup-timer)
- [Run a Manual Backup](#run-a-manual-backup)
- [File Permissions](#file-permissions)
- [Firewall and Network Exposure](#firewall-and-network-exposure)
- [Logs](#logs)
- [Upgrade](#upgrade)
- [Repair](#repair)
- [Uninstall](#uninstall)
- [Rollback](#rollback)
- [Troubleshooting](#troubleshooting)
- [Security Checklist](#security-checklist)
- [Remaining Linux Work](#remaining-linux-work)
- [Screenshots](#screenshots)
- [Graphical Debian Setup Package](#graphical-debian-setup-package)

</details>

CareQFlow includes a packaged Linux installation workflow for supported Debian-based systems.

The Linux release is distributed as a versioned tar archive containing the production backend, prebuilt frontend, Linux installer scripts, Caddy configuration, and systemd service definitions.

CareQFlow is intended for private or controlled deployment. This guide does not describe a general public internet hosting architecture, managed hosting service, or complete compliance program. Organizations remain responsible for their own security, privacy, legal, operational, and compliance requirements.

## Current Status

The repository currently includes:

```text
deployment/linux/
├── Caddyfile
├── CareQFlow-AdminSetup.sh
├── install-production.sh
├── uninstall-production.sh
├── installer/
│   ├── build-payload.ps1
│   ├── invoke-install.sh
│   └── gui/
│       ├── installer.py
│       └── build-gui-deb.py
├── networking/
│   ├── Export-CareQFlowClientTrust.sh
│   ├── Install-CareQFlowClientTrust.sh
│   └── Set-CareQFlowNetworkAccess.sh
└── systemd/
    ├── carequeue-api.service
    ├── carequeue-backup.service
    ├── carequeue-backup.timer
    └── carequeue-caddy.service
```

Implemented Linux deployment capabilities include:

- Versioned `CareQFlow-Linux-Setup-<version>.tar.gz` release packages
- Install, upgrade, repair, rollback, and uninstall modes
- Ubuntu and Debian distribution validation
- Dedicated `carequeue` system account and group
- Production application, configuration, runtime, and log directories
- Prebuilt frontend installation
- Isolated production Python virtual environment creation
- Backend dependency installation and import validation
- Production environment-file creation
- Independent field-encryption, SQLCipher, and backup-encryption keys
- Preservation of existing production configuration during upgrade and repair
- Verified pre-upgrade encrypted database backups and application archives
- Failed-upgrade recovery records with durable rollback states
- Rollback of the previous application, database, systemd service definitions, and installed-version metadata
- Trusted production data-root migration for existing configuration
- SQLCipher production database configuration
- Hardened CareQFlow API systemd service
- Hardened CareQFlow Caddy systemd service
- Encrypted backup service and daily backup timer
- Automatic Caddy installation when it is not already available
- Same-origin HTTPS through Caddy
- Local `careqflow.local` hostname configuration
- Local Only, Secure LAN and Tailscale network modes
- Secure LAN access through an administrator-selected RFC1918 private IPv4 address
- Dual HTTPS access through `careqflow.local` and the selected private IPv4 address in Secure LAN mode
- UFW and firewalld integration for subnet-scoped TCP 443 access
- Preservation of the loopback-only FastAPI listener in all network modes
- Caddy internal certificate-authority trust setup on the Linux host
- Secure LAN client trust-package generation
- SHA-256 certificate fingerprint verification during client onboarding
- Linux client certificate trust installation through `update-ca-certificates` or `update-ca-trust`
- Client `careqflow.local` hostname mapping to the selected CareQFlow server address
- Automatic service enablement and startup
- HTTPS frontend, liveness, and readiness validation after installation
- Interactive first-Admin setup on new installations
- Uninstall support while preserving production configuration, runtime data, and logs

The Linux installer is intended for an administrator comfortable with Linux, systemd, package installation, filesystem permissions, firewall configuration, and certificate trust.

Current limitations include:

- Linux support is currently limited to Ubuntu and Debian.
- Secure LAN currently requires an active UFW or firewalld firewall. CareQFlow does not automatically enable a disabled host firewall.
- Secure LAN requires an administrator-selected RFC1918 private IPv4 address on port 443.
- The selected Secure LAN address should remain stable. A DHCP reservation or appropriately managed static address is recommended for long-lived deployments.
- The generated client trust package must still be transferred to each approved client through an appropriate trusted process.
- Public DNS and publicly trusted certificate deployment require separate planning and configuration.
- Production disaster-recovery activation still requires operator review and validation.
- The exact target distribution and operating-system version should be validated before introducing sensitive production data.

## Graphical installer for Ubuntu and Debian

CareQFlow also provides a GTK4 setup wizard for systems with a graphical desktop.
The command-line `invoke-install.sh` remains the installation authority and is
supported for headless deployments. The GUI runs without root privileges; the
installer terminal asks for elevated access only when an operation starts.

For a development checkout, install the GUI prerequisites with the OS package
manager (not the backend Python requirements):

```bash
sudo apt update
sudo apt install python3-gi gir1.2-gtk-4.0
/usr/bin/python3 deployment/linux/installer/gui/installer.py
```

The wizard lets administrators select install, upgrade, repair, rollback, or
uninstall, and choose Local Only, Secure LAN, or Tailscale where applicable. The
Linux release archive must include `carequeue-release.env` and the bundled
installer scripts before a privileged operation can start.

### Build and install the graphical `.deb` package

The `.deb` is a **setup launcher and a copy of the versioned release payload**,
not a package containing running CareQFlow services. It is built on Ubuntu or
Debian *from the versioned Linux release archive*, after the archive has been
built and verified. `dpkg-deb` and system Python 3 are required for building:

```bash
python3 deployment/linux/installer/gui/build-gui-deb.py \
  build/linux/installer/CareQFlow-Linux-Setup-0.7.3.tar.gz \
  --output-dir build/linux/installer

sudo apt install ./build/linux/installer/CareQFlow-Setup-GUI_0.7.3_amd64.deb
```

Launch **CareQFlow Setup** from the desktop application menu or run
`careqflow-setup`. Package installation pulls in GTK4 and PyGObject through
APT, plus a terminal emulator and `sudo`. The graphical setup tool still needs
an interactive terminal for privilege elevation, license acceptance, and setup
prompts. It supports offline installation of the `.deb` only if its required
system packages are already available.

Removing `careqflow-setup-gui` removes the graphical setup launcher and its
packaged source files. It does **not** uninstall the deployed CareQFlow
application or remove clinical databases, encryption keys, backups, or logs.
Use the wizard's Uninstall operation or the supported CLI uninstall process
when that is intended.

The release workflow builds and uploads a separate `.deb` artifact from the
verified Linux tarball. CI packaging does not replace installation testing on
a supported Ubuntu or Debian desktop.

### Legacy Linux Runtime Namespace

CareQFlow retains the `carequeue` Linux runtime namespace for compatibility with existing installations.

This includes paths such as `/opt/carequeue`, `/etc/carequeue`, `/var/lib/carequeue`, and `/var/log/carequeue`, the `carequeue` service account and group, `carequeue-*` systemd unit names, `carequeue.env`, `carequeue-release.env`, and `CAREQUEUE_*` installer metadata variables.

These identifiers are compatibility interfaces and do not represent the current product name. User-facing application branding and installer messages use **CareQFlow**.

## Architecture

The packaged Linux request flow is:

```text
Browser
  |
  | HTTPS
  v
CareQFlow Caddy service
  |\
  | \__ Serves /opt/carequeue/frontend/dist
  |
  \____ Proxies /api to 127.0.0.1:8000
           |
           v
       CareQFlow API
           |
           v
   SQLCipher database
```

The API binds only to:

```text
127.0.0.1:8000
```

Caddy is the user-facing HTTP service. Do not expose Uvicorn directly to the network unless a separately reviewed deployment architecture explicitly requires it.

## Default Filesystem Layout

Application files:

```text
/opt/carequeue/
├── backend/
│   ├── authstatus_api/
│   ├── scripts/
│   ├── requirements.txt
│   ├── pyproject.toml
│   └── .venv/
├── frontend/
│   └── dist/
└── deployment/
    └── linux/
```

Runtime data:

```text
/var/lib/carequeue/
├── backups/
├── caddy/
│   ├── config/
│   └── data/
├── ClientTrust/
├── data/
├── recovery/
└── restores/
```

Configuration:

```text
/etc/carequeue/
├── carequeue.env
├── Caddyfile
├── install-state.env
└── network-access.env
```

In Secure LAN mode, `network-access.env` records the installer-managed firewall state needed for later repair, network-mode changes, and uninstall cleanup.

The configuration directory permits the `carequeue` service group to traverse the directory without making its contents generally listable. The Caddyfile is readable by the `carequeue` service account, while networking state remains root-owned.

Logs:

```text
/var/log/carequeue/
└── installer/
```

The installer supports environment overrides for the application, data, configuration, and log roots, but the packaged systemd units are designed for the default paths above. Treat path changes as an advanced deployment change that requires service-unit review and validation.

## Service Account

The installer creates or reuses the dedicated system account and group:

```text
carequeue
```

The service account is created without an interactive login shell and is used by the CareQFlow API, Caddy, and backup services.

Do not run the long-lived application services under an ordinary administrator account.

## Build the Linux Release Archive

From the repository root, build the production frontend first:

```powershell
npm --prefix frontend run build
```

Then build the Linux release archive:

```powershell
.\deployment\linux\installer\build-payload.ps1
```

A specific version may also be supplied:

```powershell
.\deployment\linux\installer\build-payload.ps1 -Version 0.7.3
```

The package is written under:

```text
build/linux/installer/
```

For CareQFlow v0.7.3, the expected release filename is:

```text
CareQFlow-Linux-Setup-0.7.3.tar.gz
```

The build script validates required payload sources, requires an existing production frontend build, stages the production files, normalizes Linux deployment text files to LF line endings, and creates the compressed tar archive.

## Install the Release Package

Transfer the reviewed release archive to the target Linux system and extract it into a temporary installation directory.

For example:

```bash
mkdir carequeue-installer

tar -xzf CareQFlow-Linux-Setup-0.7.3.tar.gz \
  -C carequeue-installer

cd carequeue-installer
```

Run the installer as root:

```bash
sudo bash deployment/linux/installer/invoke-install.sh install
```

The installer rejects `install` mode if an existing CareQFlow installation is already detected. Use `upgrade` or `repair` for an existing installation.

Installer logs are written under:

```text
/var/log/carequeue/installer/
```

Keep the release archive and installer log until installation validation is complete.

## Supported Linux Distributions

The current production installer validates `/etc/os-release` and supports:

```text
Ubuntu
Debian
```

Other distributions are rejected by the installer.

The installer uses `apt` and installs required packages including Python, Python virtual-environment support, build tools, SQLCipher development libraries, certificates, and `curl`.

## What the Installer Does

A new installation performs the following high-level sequence:

1. Requires root privileges.
2. Validates the requested installer mode.
3. Resolves the requested or previously installed network mode.
4. Validates the application origin and Secure LAN private IPv4 address when applicable.
5. Creates an installer log.
6. Validates the CareQFlow release metadata.
7. Validates the Linux distribution.
8. Installs required operating-system packages.
9. Creates or reuses the `carequeue` service account and group.
10. Creates the application, data, configuration, and log directories.
11. Installs the CareQFlow backend, prebuilt frontend, and Linux deployment files.
12. Recreates the production Python virtual environment.
13. Installs backend Python requirements.
14. Validates that the backend imports successfully.
15. Creates the production environment file on a new installation or preserves and migrates it on upgrade or repair.
16. Persists the selected network mode and application origin.
17. Installs CareQFlow systemd units.
18. Installs Caddy if needed.
19. Disables the distribution's default Caddy service so CareQFlow can use its dedicated Caddy unit.
20. Installs and validates the CareQFlow Caddy configuration.
21. Ensures the server-local `careqflow.local` hosts entry exists.
22. Configures or removes the installer-managed Secure LAN firewall rule.
23. Enables and starts the CareQFlow API, Caddy, and backup timer.
24. Trusts the CareQFlow Caddy internal root certificate on the Linux host.
25. In Secure LAN mode, creates the client trust and onboarding package.
26. Validates the HTTPS frontend, liveness endpoint, and readiness endpoint.
27. In Secure LAN mode, validates both the selected private IPv4 origin and local `careqflow.local` origin.
28. On a new installation, launches the interactive first-Admin setup utility.

If a required step fails, the installer stops with an error rather than continuing as though installation succeeded.

## Network Access Modes and Application Origin

### Tailscale access

The installer also supports Tailscale mode. Install and connect Tailscale on the host before choosing this mode. Use an HTTPS application origin containing the host's actual Tailscale IPv4 address; setup validates that the selected address belongs to the host. Configure tailnet access policy separately and establish trust in the CareQFlow HTTPS certificate on approved clients. CareQFlow does not administer the tailnet or grant access to arbitrary devices. Do not expose the loopback API or forward public internet ports.

CareQFlow supports three Linux network modes:

```text
LocalOnly
SecureLan
Tailscale
```

### Local Only

Local Only is the default.

The application origin is:

```text
https://careqflow.local
```

The CareQFlow server maps `careqflow.local` to loopback for local browser access.

A normal local-only installation is:

```bash
sudo bash deployment/linux/installer/invoke-install.sh install
```

The FastAPI backend remains bound to:

```text
127.0.0.1:8000
```

### Secure LAN

Secure LAN allows approved devices on the same trusted private network to reach the CareQFlow server through Caddy over HTTPS.

Secure LAN requires an explicit RFC1918 private IPv4 HTTPS origin. For example:

```bash
sudo bash deployment/linux/installer/invoke-install.sh install \
  --network-mode SecureLan \
  --application-origin https://192.168.1.25
```

The selected address must:

- Use HTTPS
- Use an IPv4 address
- Be within `10.0.0.0/8`, `172.16.0.0/12`, or `192.168.0.0/16`
- Use port 443 or the default HTTPS port
- Be assigned to a local network interface on the CareQFlow server

The address is administrator-selected and is not hardcoded by CareQFlow.

In Secure LAN mode:

- Caddy serves both `https://careqflow.local` and the selected private IPv4 origin.
- FastAPI remains bound only to `127.0.0.1:8000`.
- TCP 8000 is not opened to client devices.
- CareQFlow requires an active supported host firewall.
- UFW or firewalld is configured to allow TCP 443 from the server's selected local subnet.
- CareQFlow records its managed firewall state for later cleanup.
- A client trust package is generated for onboarding approved devices.

CareQFlow intentionally does not automatically enable an inactive firewall. Enabling or changing the host firewall can affect unrelated services such as SSH and remains an administrator decision.

Do not use router port forwarding to expose a Secure LAN CareQFlow installation directly to the public internet.

For long-lived Secure LAN deployments, use a stable private server address. A DHCP reservation or appropriately managed static address is recommended because changing the address can invalidate saved application-origin settings, firewall state, client hostname mappings, and the expected HTTPS server identity.

### Upgrade and Repair Behavior

Upgrade and repair preserve the installed network mode and application origin when no replacement network options are supplied.

For example:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair
```

preserves an existing Secure LAN configuration.

To explicitly change an existing installation to Secure LAN:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair \
  --network-mode SecureLan \
  --application-origin https://192.168.1.25
```

To return an installation to Local Only:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair \
  --network-mode LocalOnly
```

Legacy installations without stored network-mode metadata are treated as Local Only.

## Production Environment File

The installer creates the production environment file at:

```text
/etc/carequeue/carequeue.env
```

On a new installation, it generates independent secrets for:

```text
AUTHSTATUS_ENCRYPTION_KEY
AUTHSTATUS_SQLCIPHER_KEY
AUTHSTATUS_BACKUP_ENCRYPTION_KEY
```

The generated configuration includes production settings such as:

```env
AUTHSTATUS_APP_ENVIRONMENT=production
AUTHSTATUS_SESSION_COOKIE_SECURE=true
```

Default trusted storage paths include:

```env
AUTHSTATUS_PRODUCTION_DATA_ROOT=/var/lib/carequeue
AUTHSTATUS_DATABASE_PATH=/var/lib/carequeue/data/auth_tracker.sqlcipher.db
AUTHSTATUS_BACKUP_DIRECTORY=/var/lib/carequeue/backups
AUTHSTATUS_RESTORE_DIRECTORY=/var/lib/carequeue/restores
```

The installer also configures the exact application origin as the allowed CORS origin.

For a new production installation, do not replace the generated keys with development keys or placeholder values.

## Environment File Permissions

The installer sets:

```text
Owner: root
Group: carequeue
Mode: 0640
```

for:

```text
/etc/carequeue/carequeue.env
```

Do not print the environment file contents into logs, tickets, screenshots, chat messages, or public documentation.

## Upgrade and Repair Configuration Preservation

When `/etc/carequeue/carequeue.env` already exists, the installer preserves it rather than generating new encryption keys.

During the current migration path, legacy unsafe-path override settings are removed and the trusted production data root is written as:

```text
AUTHSTATUS_PRODUCTION_DATA_ROOT=/var/lib/carequeue
```

The existing database and encryption keys must remain available across upgrades and repairs. Replacing them can make existing encrypted data unreadable.

## Database Encryption

Production configuration default database path:

```text
/var/lib/carequeue/data/auth_tracker.sqlcipher.db
```

The installer installs SQLCipher development libraries and the application's Python requirements.

Before using real sensitive data, validate that the deployed database is actually encrypted and cannot be read as ordinary plaintext SQL.

## CareQFlow API Service

The repository includes:

```text
deployment/linux/systemd/carequeue-api.service
```

The installer installs it as:

```text
/etc/systemd/system/carequeue-api.service
```

The service:

- Runs as `carequeue:carequeue`
- Uses `/opt/carequeue/backend` as its working directory
- Loads `/etc/carequeue/carequeue.env`
- Forces production application mode
- Runs the installed Python virtual environment
- Starts Uvicorn with one worker
- Binds to `127.0.0.1:8000`
- Trusts forwarded proxy information only from loopback
- Disables Uvicorn access logging
- Restarts after unexpected failure
- Uses a restrictive `UMask`
- Prevents privilege escalation
- Uses a private temporary directory
- Restricts home-directory visibility
- Makes the general filesystem read-only
- Allows writes only under the CareQFlow runtime and log roots

Check status:

```bash
sudo systemctl status carequeue-api.service
```

Review logs:

```bash
sudo journalctl \
  -u carequeue-api.service \
  --since today
```

## CareQFlow Caddy Service

The repository includes:

```text
deployment/linux/systemd/carequeue-caddy.service
```

The installer installs it as:

```text
/etc/systemd/system/carequeue-caddy.service
```

CareQFlow uses this dedicated unit instead of the distribution's default `caddy.service`. New amd64 release packages include the locked, binary-scanned Caddy executable at `/opt/carequeue/deployment/linux/vendor/caddy`. The installer verifies its packaged SHA-256 before installation and again before execution. Release archive authenticity must be verified separately. The installer does not download Caddy from a distribution repository.

The service:

- Runs as `carequeue:carequeue`
- Requires the CareQFlow API service
- Uses Caddy data under `/var/lib/carequeue/caddy`
- Loads `/etc/carequeue/Caddyfile`
- Uses only the capability needed to bind low-numbered network ports
- Prevents privilege escalation
- Uses a private temporary directory
- Restricts home-directory visibility
- Makes the general filesystem read-only
- Allows writes to the CareQFlow Caddy data directory

Check status:

```bash
sudo systemctl status carequeue-caddy.service
```

Review logs:

```bash
sudo journalctl \
  -u carequeue-caddy.service \
  --since today
```

## Caddy Configuration

The installer writes the active configuration to:

```text
/etc/carequeue/Caddyfile
```

The installed configuration always serves:

```text
https://careqflow.local
```

In Secure LAN mode, the installer also adds the administrator-selected private IPv4 HTTPS origin.

The resulting Caddy configuration:

- Uses Caddy's internal certificate authority
- Provides certificates for the configured CareQFlow HTTPS identities
- Enables `zstd` and `gzip`
- Adds security response headers
- Removes the `Server` response header
- Proxies `/api` and `/api/*` to `127.0.0.1:8000`
- Serves the frontend from `/opt/carequeue/frontend/dist`
- Uses `/index.html` as the SPA fallback

The installer validates the generated Caddy configuration before starting CareQFlow services.

The installed Caddyfile is owned by `root:carequeue-caddy` with mode `0640`, allowing the CareQFlow Caddy service to read it without making it world-readable.

## Local Hostname

The CareQFlow server maintains:

```text
127.0.0.1 careqflow.local # CareQFlow
```

in its local `/etc/hosts` file.

This preserves friendly local access at:

```text
https://careqflow.local
```

In Secure LAN mode, approved client devices can also use `careqflow.local` after running the generated client trust installer. The client installer maps `careqflow.local` to the administrator-selected private server address.

## Certificate Trust

CareQFlow uses Caddy's internal certificate authority for its private HTTPS deployment.

The Linux installation host trusts the CareQFlow Caddy root certificate during installation.

In Secure LAN mode, CareQFlow additionally creates:

```text
/var/lib/carequeue/ClientTrust/
```

containing:

```text
CareQFlow-Root-CA.crt
Install-CareQFlowClientTrust.sh
CLIENT-ONBOARDING.txt
SHA256SUMS.txt
```

The export contains the public CA certificate only. The exporter checks the package for private-key material and refuses to produce a package containing private keys.

`CLIENT-ONBOARDING.txt` contains the selected server origin and the SHA-256 certificate fingerprint needed to verify the CA before trust installation.

Transfer this package to an approved client through an appropriate trusted process.

On a supported Linux client, follow the generated onboarding instructions. The command is structured like:

```bash
sudo bash ./Install-CareQFlowClientTrust.sh \
  --certificate ./CareQFlow-Root-CA.crt \
  --expected-fingerprint "<SHA-256 fingerprint>" \
  --application-origin "https://192.168.1.25"
```

The client installer:

- Requires root privileges
- Validates the selected RFC1918 HTTPS origin
- Rejects certificates containing private-key material
- Requires a valid X.509 CA certificate
- Checks current certificate validity
- Verifies that the certificate is self-consistent as a root CA
- Requires an exact SHA-256 fingerprint match
- Installs the root certificate through `update-ca-certificates` or `update-ca-trust`
- Adds or updates the client's `/etc/hosts` mapping for `careqflow.local`

After successful onboarding, both of these can be used when applicable:

```text
https://careqflow.local
https://<selected-private-ip>
```

Do not bypass browser certificate warnings or disable TLS certificate validation.

## Health Checks

The installer performs post-installation checks against the configured application origin for:

```text
/
/api/health/live
/api/health/ready
```

It accepts successful 2xx and 3xx responses and retries transient failures before declaring installation unsuccessful.

You can also check the API directly on the Linux server:

```bash
curl \
  --fail \
  --silent \
  --show-error \
  http://127.0.0.1:8000/api/health/live
```

```bash
curl \
  --fail \
  --silent \
  --show-error \
  http://127.0.0.1:8000/api/health/ready
```

Check the HTTPS deployment:

```bash
curl \
  --fail \
  --silent \
  --show-error \
  https://careqflow.local/api/health/live
```

```bash
curl \
  --fail \
  --silent \
  --show-error \
  https://careqflow.local/api/health/ready
```

### Legacy runtime namespace

CareQFlow retains the `carequeue` Linux runtime namespace for compatibility with existing installations.

This includes installation and data paths such as `/opt/carequeue`, `/etc/carequeue`, `/var/lib/carequeue`, and `/var/log/carequeue`, as well as `carequeue-*` systemd unit names and `CAREQUEUE_*` installer metadata variables.

These identifiers are implementation and upgrade compatibility interfaces. They should not be interpreted as the current product name. User-facing documentation, installer messages, and application branding use **CareQFlow**.

## First-Time Admin Setup

On a new installation, `invoke-install.sh install` launches the installed Admin setup utility:

```text
/opt/carequeue/deployment/linux/CareQFlow-AdminSetup.sh
```

The setup utility checks whether initial Admin setup is still available and, when required, prompts interactively for the first Admin account.

Do not place the Admin password on the command line or in shell history.

If initial setup has already been completed, the first-Admin endpoint is no longer available for creating another account.

## Governance Attestation

After the first Admin signs in through the browser, CareQFlow requires the current organization governance attestation before normal protected application functionality becomes available.

The attestation records information including:

- Organization name
- Deployment mode
- Accepting Admin
- Acceptance timestamp
- CareQFlow application version
- Governance attestation version

Governance history is append-only and is visible to Admin users on the System page.

The in-application governance workflow supports organizational security and compliance processes. Accepting the attestation does not itself execute a Business Associate Agreement or establish HIPAA compliance.

## Browser Smoke Test

After installation, open CareQFlow in a supported browser and confirm:

- The CareQFlow HTTPS certificate is trusted on the client device.
- The login page loads over HTTPS.
- Browser API calls use the same HTTPS origin.
- No browser request goes directly to `127.0.0.1:8000`.
- Initial Admin login works.
- The governance attestation appears when required.
- After governance acceptance, the normal application loads.
- A representative protected workflow loads successfully.
- Logout works and returns the browser to the login state.

Use synthetic data for deployment validation.

## Encrypted Backup Service

The repository includes:

```text
deployment/linux/systemd/carequeue-backup.service
```

The installer installs the service and its timer automatically.

The backup service runs the project's encrypted backup script from the installed Python environment and writes backups under:

```text
/var/lib/carequeue/backups
```

It loads the production environment from:

```text
/etc/carequeue/carequeue.env
```

The service uses systemd hardening including:

```ini
PrivateTmp=true
NoNewPrivileges=true
ProtectHome=true
ProtectSystem=strict
UMask=0077
```

The backup directory is explicitly writable while the general filesystem remains protected.

## Backup Timer

The installer enables:

```text
carequeue-backup.timer
```

The current schedule uses:

```ini
OnCalendar=*-*-* 02:00:00
RandomizedDelaySec=15m
Persistent=true
```

This means the backup runs daily around 2:00 AM, may be delayed by up to 15 minutes, and may run after startup if a scheduled run was missed while the system was unavailable.

Check the timer:

```bash
sudo systemctl status carequeue-backup.timer
```

List its next run:

```bash
systemctl list-timers carequeue-backup.timer
```

## Run a Manual Backup

Start the one-shot service:

```bash
sudo systemctl start carequeue-backup.service
```

Check the result:

```bash
sudo systemctl status carequeue-backup.service
```

A successful one-shot service may return to:

```text
inactive (dead)
```

after the task completes. Review the result and logs rather than treating that state alone as failure.

Review logs:

```bash
sudo journalctl \
  -u carequeue-backup.service \
  --since today
```

Confirm encrypted backups exist:

```bash
sudo find \
  /var/lib/carequeue/backups \
  -maxdepth 1 \
  -type f \
  -name "*.db.enc" \
  -printf "%TY-%Tm-%Td %TH:%TM:%TS %s %f\n"
```

A successful service result is not sufficient by itself. Confirm that the backup file is present, nonempty, encrypted, and recoverable through a staged restore test.

See [Backup and Recovery](../workflows/backup-and-recovery.md).

## File Permissions

Review runtime ownership and permissions:

```bash
sudo find \
  /var/lib/carequeue \
  -maxdepth 2 \
  -printf "%M %u %g %p\n"
```

The installer uses restrictive ownership and permissions for production configuration and runtime storage. Do not make the database, encryption keys, backups, recovery files, or logs world-readable or world-writable.

## Firewall and Network Exposure

The FastAPI backend remains loopback-only in all network modes:

```text
127.0.0.1:8000
```

Secure LAN mode requires an active supported host firewall.

CareQFlow supports:

```text
UFW
firewalld
```

For UFW, CareQFlow adds an inbound rule equivalent to:

```text
TCP 443 from the selected local subnet
```

For firewalld, CareQFlow adds an equivalent permanent rich rule to the applicable zone.

CareQFlow does not open TCP 8000.

The firewall configuration is recorded in:

```text
/etc/carequeue/network-access.env
```

so a later repair, network-mode change, or uninstall can remove the previously managed rule.

Review listening sockets with:

```bash
sudo ss -lntp
```

For a Secure LAN deployment, also review the active firewall configuration.

UFW:

```bash
sudo ufw status verbose
```

firewalld:

```bash
sudo firewall-cmd --list-all
```

Do not expose:

- The Uvicorn API port directly
- Database files
- Backup storage
- Recovery storage
- Administrative services beyond what the environment requires
- CareQFlow through public router port forwarding

CareQFlow does not automatically enable a disabled firewall. Configure the host firewall carefully so unrelated administration services are not unintentionally disrupted.

## Logs

Installer logs:

```text
/var/log/carequeue/installer/
```

API logs:

```bash
sudo journalctl \
  -u carequeue-api.service \
  --since today
```

CareQFlow Caddy logs:

```bash
sudo journalctl \
  -u carequeue-caddy.service \
  --since today
```

Backup logs:

```bash
sudo journalctl \
  -u carequeue-backup.service \
  --since today
```

Before sharing logs, review them for hostnames, usernames, internal paths, credentials, tokens, database errors, and other sensitive information.

## Upgrade

Before upgrading:

1. Confirm a recent verified encrypted backup exists.
2. Preserve the current release package until validation is complete.
3. Preserve a verified pre-upgrade backup until the upgraded installation has been fully validated.
4. Review the release notes and [upgrade documentation](../operations/upgrades.md).
5. Confirm the production environment file and all required encryption keys are accounted for.
6. Confirm the current installation is healthy.
7. Confirm sufficient disk space is available for application files, the database, logs, backups, and recovery data.
8. Extract the new release package into a temporary installer directory.

Run:

```bash
sudo bash deployment/linux/installer/invoke-install.sh upgrade
```

Upgrade mode requires an existing installation. It preserves the existing production configuration and runtime data while reinstalling application files, recreating the Python environment, reinstalling service definitions, validating Caddy, restarting services, and rerunning health checks.

When the upgraded CareQFlow API starts, database initialization may apply registered versioned schema migrations that have not yet been recorded in the database's `schema_migrations` ledger.

Already applied migrations are skipped. Each new migration is applied through the migration framework and is recorded only after successful application.

Do not manually edit the migration ledger to bypass a failed upgrade.

A database migrated by a newer CareQFlow release is not automatically guaranteed to be compatible with an older CareQFlow application release. Keep the verified pre-upgrade backup available until rollback is no longer required.

After the installer completes, verify:

1. `carequeue-api.service` is active.
2. `carequeue-caddy.service` is active.
3. The encrypted backup timer remains enabled.
4. HTTPS frontend access succeeds.
5. Liveness and readiness checks pass.
6. Login succeeds.
7. Governance status shows the expected attestation version and document revision.
8. A representative authorization workflow works correctly.
9. Backup and recovery functionality remains available.

If the API fails to start after an upgrade, review the API journal and installer log before retrying the upgrade or modifying production data:

```bash
sudo journalctl \
  -u carequeue-api.service \
  --since today
```

```text
/var/log/carequeue/installer/
```

A migration failure should be investigated rather than worked around by deleting migration records or manually altering the production schema.

Before application replacement, a supported upgrade preserves recovery material for a possible failed-upgrade rollback. This includes a verified encrypted pre-upgrade database backup, a verified archive of the previously installed application payload, its SHA256 checksum, version information, and an upgrade recovery record.

If the upgrade fails after those recovery assets are created, the recovery record is marked `failed` and may be used by rollback mode.

Do not delete the preserved recovery record, pre-upgrade database backup, or application archive until the failed upgrade has been investigated and rollback is no longer required.

## Repair

Repair an existing installation with:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair
```

Repair mode requires an existing installation and preserves production configuration and runtime data.

When no network options are supplied, repair preserves the installed network mode and application origin.

To explicitly configure Secure LAN during repair:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair \
  --network-mode SecureLan \
  --application-origin https://192.168.1.25
```

To return the installation to Local Only:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair \
  --network-mode LocalOnly
```

Repair reapplies the expected Caddy configuration, managed firewall state, systemd services, and other packaged deployment components.

After repair, confirm service health, HTTPS access, firewall state, login, governance state, and a representative application workflow.

## Uninstall

Run uninstall from an extracted CareQFlow release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh uninstall
```

The uninstall workflow:

- Disables and stops the CareQFlow backup timer
- Disables and stops the CareQFlow Caddy service
- Disables and stops the CareQFlow API service
- Removes the CareQFlow systemd unit files
- Removes `/opt/carequeue`
- Removes the installer-managed `careqflow.local` hosts entry

A normal uninstall intentionally preserves:

```text
/etc/carequeue
/var/lib/carequeue
/var/log/carequeue
```

This means the database, encryption keys, backups, recovery data, and logs are not automatically deleted.

Do not manually remove preserved production data unless retention, recovery, and destruction requirements have been reviewed and the required backups and keys are accounted for.

## Rollback

Rollback is available for a supported failed upgrade when CareQFlow preserved a valid failed-upgrade recovery record and the required pre-upgrade recovery assets.

Run rollback from an extracted CareQFlow release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh rollback
```

Rollback mode requires an existing CareQFlow installation and resolves the newest eligible failed-upgrade recovery record under:

```text
/var/lib/carequeue/recovery/upgrades
```

Linux upgrade recovery records use versioned environment-style files named:

```text
upgrade-*.env
```

An eligible record must have:

```text
CAREQUEUE_UPGRADE_STATUS=failed
```

and must reference the required recovery assets.

The rollback resolver validates:

- The failed recovery record
- The pre-upgrade encrypted database backup
- The preserved previous application archive
- The recorded SHA256 checksum for that application archive

If the required assets are missing, empty, malformed, or fail checksum verification, rollback stops rather than continuing with an unverified recovery state.

### Rollback Sequence

The packaged rollback workflow performs the following high-level sequence:

1. Select the newest eligible failed-upgrade recovery record.
2. Verify the preserved application archive and its SHA256 checksum.
3. Stage and validate the previous application payload.
4. Preserve the failed incoming application before replacing it.
5. Record the failed application recovery asset.
6. Stop CareQFlow services before application replacement.
7. Replace the failed application with the staged previous application.
8. Restore the previous systemd service definitions and reload systemd.
9. Stage the verified pre-upgrade encrypted database backup.
10. Record the durable `rollback_staged` recovery state.
11. Stop `carequeue-api.service` before database activation.
12. Activate the staged pre-upgrade database using the installed recovery tooling.
13. Record the durable `rollback_activated` recovery state.
14. Start `carequeue-api.service`.
15. Start `carequeue-caddy.service`.
16. Restore and enable `carequeue-backup.timer`.
17. Validate that the API, Caddy, and backup timer are active.
18. Validate application health and readiness.
19. Restore the previous installed-version metadata.
20. Mark the recovery record `rollback_completed`.
21. Remove temporary rollback application staging directories.

A successful rollback does not simply replace application files. It restores the previous application and pre-upgrade database together, restores service definitions, brings the expected services back online, and validates the recovered deployment before recording completion.

### Durable Rollback States

The recovery record may move through rollback-specific states including:

```text
rollback_staged
rollback_activated
rollback_completed
```

The installer may also record a more specific application-restoration state when it must restore the failed incoming application after an application replacement failure.

These states are intended to preserve where recovery stopped. Do not manually rewrite them to force a later recovery step.

### If Rollback Fails

A rollback failure after database activation is materially different from a failure before activation.

If database activation does not complete successfully, the API remains stopped for safety and the installer reports the recovery failure.

If the database has already been activated but later service or health validation fails, do not assume rollback completed merely because the previous database is active. Preserve the recovery record and installer log and investigate the current service and database state before attempting another recovery operation.

Review:

```text
/var/log/carequeue/installer/
/var/lib/carequeue/recovery/upgrades
/var/lib/carequeue/backups
/var/lib/carequeue/restores
```

Do not delete recovery records, failed-application preservation data, pre-upgrade backups, or application archives while the rollback state is under investigation.

### Validate a Completed Rollback

After rollback reports success, confirm:

```bash
sudo systemctl status carequeue-api.service
```

```bash
sudo systemctl status carequeue-caddy.service
```

```bash
sudo systemctl status carequeue-backup.timer
```

Then confirm application health:

```bash
curl   --fail   --silent   --show-error   https://careqflow.local/api/health/live
```

```bash
curl   --fail   --silent   --show-error   https://careqflow.local/api/health/ready
```

Also verify:

- The expected previous CareQFlow version is reported.
- Login succeeds.
- Governance state remains available.
- A representative authorization workflow can access the restored data.
- Encrypted backup functionality remains available.

Use synthetic data for rollback validation whenever possible.

See [Upgrades](../operations/upgrades.md), [Backup and Recovery](../workflows/backup-and-recovery.md), and [Health Checks](../operations/health-checks.md).

## Troubleshooting

### The installer says CareQFlow is already installed

Use:

```bash
sudo bash deployment/linux/installer/invoke-install.sh upgrade
```

or:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair
```

If a supported upgrade failed and a valid failed-upgrade recovery record exists, rollback may also be appropriate:

```bash
sudo bash deployment/linux/installer/invoke-install.sh rollback
```

`install` mode intentionally refuses to overwrite an existing detected installation.

### Upgrade, repair, or rollback says CareQFlow is not installed

The installer considers CareQFlow installed when both of these exist:

```text
/opt/carequeue/backend
/etc/carequeue/carequeue.env
```

Review whether the installation is incomplete or whether nondefault paths were used.

### Rollback says no failed upgrade recovery record was found

Rollback only operates on an eligible failed-upgrade recovery record.

Review:

```bash
sudo find   /var/lib/carequeue/recovery/upgrades   -maxdepth 1   -type f   -name 'upgrade-*.env'   -printf '%TY-%Tm-%Td %TH:%TM:%TS %s %p\n'
```

Do not create or edit a recovery record manually just to make rollback proceed.

If an upgrade failed but no eligible recovery record exists, preserve the current installation, logs, backups, and recovery directories before taking additional state-changing action.

### Rollback archive checksum verification fails

Do not bypass checksum validation.

Preserve the failed recovery record and referenced application archive. A checksum mismatch means the preserved application archive does not match the recovery metadata and should not be activated without investigation.

### Rollback reaches `rollback_activated` but not `rollback_completed`

Treat this as an incomplete recovery state.

Review:

```bash
sudo systemctl status carequeue-api.service
sudo systemctl status carequeue-caddy.service
sudo systemctl status carequeue-backup.timer
```

Then review the newest installer log and relevant service journals.

Do not mark the recovery record complete manually.

### CareQFlow API service is not running

Check status:

```bash
sudo systemctl status carequeue-api.service
```

Review logs:

```bash
sudo journalctl \
  -u carequeue-api.service \
  --since today
```

Confirm the environment file exists and the database and runtime paths are accessible to the `carequeue` service account.

### CareQFlow Caddy service is not running

Check status:

```bash
sudo systemctl status carequeue-caddy.service
```

Review logs:

```bash
sudo journalctl \
  -u carequeue-caddy.service \
  --since today
```

Validate the installed Caddyfile:

```bash
sudo /opt/carequeue/deployment/linux/vendor/caddy validate \
  --config /etc/carequeue/Caddyfile \
  --adapter caddyfile
```

### Caddy cannot connect to the API

Confirm Uvicorn is listening on loopback:

```bash
sudo ss -lntp | grep 8000
```

Test the API directly:

```bash
curl \
  --fail \
  http://127.0.0.1:8000/api/health/live
```

If direct health succeeds but HTTPS fails, inspect the CareQFlow Caddy service and Caddy configuration.

### Browser does not trust the certificate

For a Secure LAN client, confirm that the generated client trust package was transferred from the intended CareQFlow server and that the supplied SHA-256 fingerprint was independently verified.

Run the command from `CLIENT-ONBOARDING.txt` on the approved client.

Confirm that the root certificate was installed through the operating system trust store.

Do not bypass the certificate warning or disable certificate validation.

### `careqflow.local` does not resolve from a Secure LAN client

Confirm that the generated Linux client trust installer completed successfully.

On the client, review:

```bash
grep careqflow.local /etc/hosts
```

The expected mapping uses the selected private CareQFlow server address.

Also confirm that the server address has not changed since the client was onboarded. If the server uses DHCP, a DHCP reservation or appropriately managed static address is recommended.

### Frontend loads but routes return 404

Confirm the installed Caddyfile contains SPA fallback behavior using:

```caddyfile
try_files {path} /index.html
```

Confirm the frontend build exists:

```text
/opt/carequeue/frontend/dist/index.html
```

### Browser requests `localhost:8000`

The production frontend was built with an inappropriate development API override.

Rebuild the frontend for same-origin production API requests and recreate the release package.

### Backend import or startup fails

Check the API service logs first.

You can also validate the installed backend from the server:

```bash
cd /opt/carequeue/backend

sudo -u carequeue \
  /opt/carequeue/backend/.venv/bin/python \
  -c "import authstatus_api.main"
```

Review configuration errors without printing secrets.

### Backup service cannot write

Review:

```bash
sudo systemctl status carequeue-backup.service
```

```bash
sudo journalctl \
  -u carequeue-backup.service \
  --since today
```

Check the backup directory:

```bash
sudo ls -ld /var/lib/carequeue/backups
```

Confirm it is writable by the `carequeue` service account.

### Environment file is rejected

Production validation may reject placeholder secrets, unsafe paths, development origins, invalid encryption settings, or malformed configuration values.

Fix the specific rejected setting. Do not weaken production validation merely to make startup succeed.

## Security Checklist

Before using real sensitive data, confirm:

- The target operating system and version have been validated.
- The API binds only to loopback.
- The selected Secure LAN address is stable when Secure LAN is enabled.
- An active UFW or firewalld firewall protects the Secure LAN host.
- Only TCP 443 is permitted by the CareQFlow-managed LAN rule.
- TCP 8000 is not reachable from client devices.
- The client trust package contains no private key material.
- Certificate fingerprints are verified before client trust installation.
- The CareQFlow Caddy service is the intended user-facing HTTP service.
- HTTPS is valid and trusted on every approved client device.
- The deployment hostname resolves only where intended.
- The production environment file remains restricted.
- Production encryption keys are independent and recoverable through an approved key-custody process.
- The deployed SQLCipher database has been verified as encrypted.
- Runtime, backup, recovery, and log directories are not broadly readable.
- Automatic encrypted backups are enabled.
- Recent backup files exist and are nonempty.
- Backup restore testing has been performed.
- Failed-upgrade recovery assets are retained until upgrade validation or rollback is complete.
- Rollback procedures have been tested on the target operating-system family before relying on them for production recovery.
- Off-host backup policy is documented when required.
- Firewall and network exposure have been reviewed.
- The `carequeue` service account has only the access it requires.
- Operating-system security updates are managed.
- Caddy and application dependencies are maintained.
- First-Admin setup is complete.
- Governance attestation is complete for the current required version.
- User roles and MFA requirements have been reviewed.
- Access review procedures exist.
- Incident-response procedures exist.
- Legal and compliance review is complete.

## Remaining Linux Work

The primary remaining Linux deployment work includes:

- Broader tested distribution and operating-system coverage
- Additional automated release-package smoke testing
- Expanded disaster-recovery activation testing and documentation
- Validation of reboot, interrupted-upgrade, rollback-interruption, and service-failure scenarios across supported systems
- Continued hardening and lifecycle testing of Secure LAN certificate distribution, renewal, and client re-onboarding
- Broader validation of UFW and firewalld behavior across supported operating-system versions
- Better support for deployments that use an application hostname other than the packaged `careqflow.local` model

The packaged Linux installation path should still be validated on the exact target environment before introducing sensitive production data.

## Screenshots

Documentation screenshots should use synthetic data only.

Useful Linux deployment screenshots may include:

- `systemctl status carequeue-api.service`
- `systemctl status carequeue-caddy.service`
- `systemctl status carequeue-backup.timer`
- Successful HTTPS health response
- Successful backup result
- Successful rollback completion using synthetic recovery data
- CareQFlow login page over trusted HTTPS
- Governance attestation screen using synthetic organization information

Before committing screenshots:

- Remove personal usernames and hostnames where practical.
- Do not show environment-file contents.
- Do not show keys, tokens, or credentials.
- Do not show real patient or authorization records.
- Review terminal history visible in the screenshot.


## Graphical Debian Setup Package

The `CareQFlow-Setup-GUI_<version>_amd64.deb` package includes the production
frontend, backend source, Linux service templates, installation scripts, and
GTK4 setup wizard. Users install the package through APT and launch
**CareQFlow Setup** from the application menu. The setup wizard handles
install, upgrade, repair, rollback, and uninstall operations.

APT resolves the GTK4, Python GObject, and terminal prerequisites declared
by the setup package. The installation scripts also provision required system
packages and an isolated Python environment. The verified Caddy binary is bundled. A network connection and
access to configured package repositories are required for those dependencies.
The Debian package is **not an offline installer** and does not ship Python
virtual environments, system libraries, or generated installation secrets.

Production archives exclude Python bytecode caches and test caches. The
archive builder stops if private key files or local `.env` files appear in
its staging directory. Installation keys, service credentials, and clinical
data are created or managed on the target system, not included in the package.

The setup package can be uninstalled separately from the deployed CareQFlow
application and its stored data.


### Service identity isolation

The API and scheduled backup use `carequeue`; the HTTPS proxy uses the separate
`carequeue-caddy` account. TLS storage is migrated in place with services stopped,
and is private to the proxy identity. The backend environment remains private to
the API group. Caddy administration uses `/run/carequeue-caddy/admin.sock` in a
private systemd runtime directory instead of a loopback TCP administration port.
Installer logs and application rollback archives are administrator-owned; the API
and backup processes cannot access them. Existing untrusted recovery entries
are rejected rather than silently adopted. Recovery staging and database
activation run as the API account with the protected production environment. Parent data and configuration directories permit traversal but
not listing or writing by unrelated users. Do not add either account to the
other service group.

After the isolation migration, rollback to a release with shared service identities or an incompatible Caddy
administration endpoint is rejected before replacing the installed application. Retain a
hardened recovery package and encrypted backup. An upgrade that fails during
permission migration may leave services stopped; repair using a hardened package
before resuming service.


### Installed runtime security verification

After clean install, repair, upgrade, reboot, or hardened rollback, run:

```bash
sudo bash /opt/carequeue/deployment/linux/verify-runtime-security.sh
```

The verifier checks service identities, actual process UIDs, path permissions,
private Caddy administration, packaged binary integrity, and trusted HTTPS
health. It does not read encryption keys, inspect patient records, trigger
backups, restore databases, or change configuration. Complete those operations
separately on synthetic VM data. A failed isolation upgrade cannot automatically
restore a pre-hardening shared-service release; retain a VM snapshot or other
trusted recovery path for the first hardened upgrade.
