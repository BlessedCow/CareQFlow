# Windows Deployment

<details>
<summary>On this page</summary>

- [Deployment Overview](#deployment-overview)
- [Network Access Modes](#network-access-modes)
- [Installed Locations](#installed-locations)
- [Windows Services](#windows-services)
- [Installer Modes](#installer-modes)
- [Build Prerequisites](#build-prerequisites)
- [Set the Release Version](#set-the-release-version)
- [Build the Installer Payload](#build-the-installer-payload)
- [Compile the Installer EXE](#compile-the-installer-exe)
- [Run the Packaged Installer](#run-the-packaged-installer)
- [First-Time Admin and Governance Setup](#first-time-admin-and-governance-setup)
- [Application Origins](#application-origins)
- [Private Hostname Configuration](#private-hostname-configuration)
- [Secure LAN Client Onboarding](#secure-lan-client-onboarding)
- [Development Environment Files](#development-environment-files)
- [Validate an Installation](#validate-an-installation)
- [Installer Logs](#installer-logs)
- [Service Logs](#service-logs)
- [Service Management](#service-management)
- [Uninstall Behavior](#uninstall-behavior)
- [Fresh Install After Uninstall](#fresh-install-after-uninstall)
- [Lower-Level PowerShell Scripts](#lower-level-powershell-scripts)
- [Backup Task](#backup-task)
- [Clean-Machine Validation](#clean-machine-validation)
- [Troubleshooting](#troubleshooting)
- [Production Database Is a Separate Instance](#production-database-is-a-separate-instance)
- [Security Checklist](#security-checklist)
- [Files Used by This Deployment](#files-used-by-this-deployment)

</details>

This guide covers a private Windows installation of CareQFlow using the packaged Windows installer.

The packaged installer is built from:

```text
deployment/windows/installer/CareQueue.iss
```

The installer uses the packaged payload created by:

```text
deployment/windows/installer/build-payload.ps1
```

A completed installation uses:

- A bundled private Python runtime for the backend
- Bundled Caddy and WinSW service binaries
- The CareQFlow API Windows service
- The CareQFlow Caddy Windows service
- Local-only, Secure LAN or Tailscale HTTPS access
- The private HTTPS hostname `careqflow.local`
- An administrator-selected private IPv4 address for Secure LAN access
- SQLCipher-backed production storage
- Runtime data under `C:\ProgramData\CareQueue`
- Application files under `C:\Program Files\CareQueue`
- A packaged first-time Admin setup workflow
- A required organization governance attestation before normal protected application access

The built-in Windows deployment supports a private local-only workstation, approved clients on the same trusted private network through Secure LAN mode, or approved tailnet clients through Tailscale mode. It is not a public internet deployment template.

CareQFlow's security controls do not establish HIPAA compliance by themselves. Before using real protected health information, review [SECURITY.md](../../SECURITY.md), [DISCLAIMER.md](../../DISCLAIMER.md), and the organization's legal, operational, and compliance requirements.

## Deployment Overview

A completed Windows installation uses this request path:

```text
Browser
  |
  | https://careqflow.local
  v
CareQueueCaddy Windows service
  |
  | Serves frontend files
  |
  \__ Proxies /api
          |
          v
CareQueueApi Windows service
          |
          | http://127.0.0.1:8000
          v
FastAPI
  |
  v
SQLCipher database under C:\ProgramData\CareQueue
```

The browser should use the HTTPS application origin. The API remains bound to the loopback interface and should not be opened directly to the network.

## Network Access Modes

### Tailscale access

The installer also supports Tailscale mode. Install and connect Tailscale on the host before choosing this mode. Use an HTTPS application origin containing the host's actual Tailscale IPv4 address; setup validates that the selected address belongs to the host. Configure tailnet access policy separately and establish trust in the CareQFlow HTTPS certificate on approved clients. CareQFlow does not administer the tailnet or grant access to arbitrary devices. Do not expose the loopback API or forward public internet ports.

The packaged Windows installer supports three network access modes:

```text
LocalOnly
SecureLan
Tailscale
```

### Local only

Local-only mode is the default.

The application is available on the CareQFlow host at:

```text
https://careqflow.local
```

The local hostname resolves to:

```text
127.0.0.1
```

No Secure LAN firewall rule is created.

The FastAPI backend remains bound to:

```text
127.0.0.1:8000
```

### Secure LAN

Secure LAN mode allows approved client devices on the same Windows Private network and local subnet to reach the CareQFlow host through Caddy over HTTPS.

During installation, upgrade, or repair, the administrator selects the private IPv4 address that clients should use.

For example:

```text
https://192.168.1.25
```

The exact address is administrator-selected and depends on the host network. It is not hardcoded by CareQFlow.

In Secure LAN mode:

- Caddy accepts both `https://careqflow.local` and the selected private IPv4 HTTPS origin.
- FastAPI remains bound only to `127.0.0.1:8000`.
- Windows Firewall permits inbound TCP 443 only on the Private profile from `LocalSubnet`.
- TCP 8000 is not opened to the network.
- The SQLCipher database remains on the CareQFlow host.
- Client devices do not install a separate CareQFlow backend or database.

Do not use router port forwarding to expose the Secure LAN listener directly to the public internet.

For reliable client access, the CareQFlow host should use a stable private address. A DHCP reservation or appropriately managed static address is recommended so the administrator-selected address does not change unexpectedly.

## Installed Locations

The Windows installer separates application files from runtime data.

### Application files

```text
C:\Program Files\CareQueue
```

This includes installed application code and packaged runtime files such as:

```text
backend/
frontend/
deployment/
runtime/
Service/
vendor/
```

The packaged backend uses the bundled runtime at:

```text
C:\Program Files\CareQueue\runtime\python\python.exe
```

The packaged Caddy executable is installed at:

```text
C:\Program Files\CareQueue\vendor\caddy\caddy.exe
```

### Runtime data

```text
C:\ProgramData\CareQueue
```

The installer creates or uses directories for runtime state, configuration, data, logs, backups, restores, recovery staging, and Caddy runtime files.

The production environment file is:

```text
C:\ProgramData\CareQueue\Config\carequeue.env
```

Do not commit, copy into documentation, paste into an issue, or share the contents of this file. It contains production encryption keys and other sensitive configuration.

## Windows Services

A complete packaged installation uses two Windows services:

```text
CareQueueApi
CareQueueCaddy
```

### CareQueueApi

The API service:

- Runs the FastAPI backend through Uvicorn
- Loads configuration from the production environment file
- Forces the application environment to `production`
- Binds to `127.0.0.1:8000`
- Trusts proxy headers only from `127.0.0.1`
- Disables Uvicorn access logging
- Starts automatically with Windows
- Restarts after unexpected failures

### CareQueueCaddy

The HTTPS service:

- Serves the production frontend
- Proxies `/api` to `127.0.0.1:8000`
- Depends on `CareQueueApi`
- Starts automatically with Windows
- Restarts after unexpected failures
- Stores its local certificate authority and runtime data under ProgramData
- Writes service logs under ProgramData

## Installer Modes

The packaged installer supports five operation modes:

```text
Install
Upgrade
Repair
Rollback
Uninstall
```

When CareQFlow is not installed, the installer presents the normal first-time Install flow.

When CareQFlow is already installed, the installer presents operation choices for Upgrade, Repair, and Uninstall. Rollback is shown only when the installer finds an eligible failed-upgrade recovery record.

A recovery record eligible for rollback is stored under:

```text
C:\ProgramData\CareQueue\Recovery\Upgrades
```

and represents a failed supported upgrade for which the required recovery assets were preserved.

When rollback is available, the operation choices include:

```text
Upgrade existing installation
Repair existing installation
Roll back most recent failed upgrade
Uninstall CareQFlow
```

### Install

Install is used when CareQFlow is not already installed.

Install creates application files, runtime directories, services, production configuration, and production encryption keys when no existing runtime configuration is present.

### Upgrade

Upgrade is used when CareQFlow is already installed.

Before upgrading:

1. Confirm a recent verified encrypted backup exists.
2. Preserve the current installer package until validation is complete.
3. Preserve a verified pre-upgrade backup until the upgraded installation has been fully validated.
4. Review the release notes and [upgrade documentation](../operations/upgrades.md).
5. Confirm the production environment file and all required encryption keys are accounted for.
6. Confirm the current installation is healthy.
7. Confirm sufficient disk space is available for application files, the database, logs, backups, restores, and recovery data.

Upgrade replaces application files and packaged runtime files while preserving runtime data and production configuration under:

```text
C:\ProgramData\CareQueue
```

When the upgraded CareQFlow API starts, database initialization may apply registered versioned schema migrations that have not yet been recorded in the database's `schema_migrations` ledger.

Already applied migrations are skipped. Each new migration is applied through the migration framework and is recorded only after successful application.

Do not manually edit the migration ledger to bypass a failed upgrade.

A database migrated by a newer CareQFlow release is not automatically guaranteed to be compatible with an older CareQFlow application release. Keep the verified pre-upgrade backup available until rollback is no longer required.

After the installer completes, verify:

1. `CareQueueApi` is running.
2. `CareQueueCaddy` is running.
3. HTTPS access to `https://careqflow.local` succeeds.
4. API health and readiness checks pass.
5. Login succeeds.
6. Governance status shows the expected attestation version and document revision.
7. A representative authorization workflow works correctly.
8. Backup and recovery functionality remains available.

If the API fails to start after an upgrade, review the Windows service state and the newest installer log before retrying the upgrade or modifying production data:

```powershell
Get-Service CareQueueApi, CareQueueCaddy |
Select-Object Name, Status, StartType
```

```powershell
$latestLog = Get-ChildItem `
    -Path "$env:ProgramData\CareQueue\Logs\Installer" `
    -Filter "CareQueue-*.log" `
    -ErrorAction SilentlyContinue |
Sort-Object LastWriteTime -Descending |
Select-Object -First 1

Get-Content `
    -LiteralPath $latestLog.FullName `
    -Tail 240
```

A migration failure should be investigated rather than worked around by deleting migration records or manually altering the production schema.

### Repair

Repair is used when CareQFlow is already installed.

Repair restores application files, packaged runtime files, service files, and expected installation structure while preserving runtime data and production configuration.

### Rollback

Rollback is used after a failed supported upgrade when CareQFlow has preserved a valid failed-upgrade recovery record and the required pre-upgrade recovery assets.

Before an upgrade replaces the installed application, the Windows deployment workflow preserves:

- A verified encrypted pre-upgrade database backup
- A verified archive of the previously installed application payload
- The SHA256 checksum for the preserved application archive
- The previous and incoming CareQFlow versions
- The installer log associated with the upgrade attempt
- A recovery record under `C:\ProgramData\CareQueue\Recovery\Upgrades`

If the upgrade later fails, the recovery record is marked `failed`. The Inno Setup installer offers Rollback only when an eligible failed recovery record is available.

Rollback performs a controlled recovery sequence:

1. Locate the most recent eligible failed-upgrade recovery record.
2. Validate the preserved database backup and previous application archive.
3. Verify the application archive SHA256 checksum.
4. Stage and validate the previous application payload before activation.
5. Preserve the failed incoming application payload for later review.
6. Stop CareQFlow services before application replacement.
7. Activate the previous application payload.
8. Stage the verified pre-upgrade encrypted database backup.
9. Record the durable `rollback_staged` recovery state.
10. Activate the staged pre-upgrade database.
11. Record the durable `rollback_activated` recovery state.
12. Start `CareQueueApi` and `CareQueueCaddy`.
13. Validate service state and post-rollback application health.
14. Restore the previous installed-version metadata.
15. Mark the recovery record `rollback_completed`.
16. Remove temporary rollback staging when cleanup succeeds.

A cleanup failure after `rollback_completed` is logged but does not invalidate an otherwise successful rollback.

If rollback fails after the pre-upgrade database has already been activated, CareQFlow attempts to stop both services again and preserves the last durable rollback state for investigation rather than replacing it with a less-specific generic failure state.

Do not manually edit rollback recovery records, preserved application checksums, or staged recovery data to force a rollback to continue.

After rollback completes, verify:

```powershell
Get-Service CareQueueApi, CareQueueCaddy |
Select-Object Name, Status, StartType
```

Then verify:

```text
https://careqflow.local
```

and confirm that the application reports the expected previous CareQFlow version and that a representative workflow can access the restored data.

For broader upgrade and rollback guidance, see:

```text
docs/operations/upgrades.md
docs/workflows/backup-and-recovery.md
docs/operations/health-checks.md
```

### Uninstall

Uninstall removes CareQFlow application files and Windows services.

Uninstall deliberately preserves runtime data under:

```text
C:\ProgramData\CareQueue
```

This preserves configuration, database files, backups, Caddy runtime files, logs, restore staging, and recovery staging unless they are removed manually after review.

## Build Prerequisites

These prerequisites are needed to build the installer package from source.

They are not intended to be required on an ordinary target machine running the packaged installer.

### 1. Windows and administrator access

Use a supported Windows system. Build and installer validation commands that install services or write under protected locations should be run from:

```text
PowerShell as Administrator
```

The deployment scripts use Windows-specific commands such as:

- `icacls`
- `Get-Service`
- `Start-Service`
- `Stop-Service`
- Scheduled Tasks cmdlets
- The Local Machine certificate store

### 2. Repository checkout

Have a clean local copy of the CareQFlow repository.

Run build commands from the repository root.

Review the working tree before building a release package:

```powershell
git status --short
```

Do not build a release package from a working tree containing unknown changes, real data, local secrets, private PDFs, or temporary restored databases.

### 3. Build Python

The payload builder needs a build-time Python executable on PATH, or an explicit path supplied through `-BuildPythonExecutable`.

Confirm Python works:

```powershell
python --version
```

### 4. Embedded Python archive

The payload builder needs a Windows embedded Python ZIP archive.

Example:

```text
local_installer_assets\python-3.14.10-embed-amd64.zip
```

This archive is used to create the private packaged runtime under:

```text
build\windows\components\python-runtime
```

and then in the installer payload under:

```text
build\windows\payload\runtime\python
```

### 5. Node.js and npm

Install Node.js and npm on the build machine.

Confirm both are available:

```powershell
node --version
npm --version
```

The payload builder uses npm to install frontend dependencies and build the production frontend.

### 6. Inno Setup

Install Inno Setup on the build machine.

The expected compiler path used in this guide is:

```text
C:\Program Files\Inno Setup 7\ISCC.exe
```

### 7. Network access for vendor assets

The payload build requires a separately scanned Caddy executable and its SHA-256. The vendor helper can download the pinned WinSW asset using:

```text
deployment/windows/installer/vendor-assets.json
```

The downloaded assets are validated by SHA256 before use.

If the WinSW asset is already cached and valid, the builder can reuse it. The historical Caddy archive in the vendor manifest is not a release input.

## Set the Release Version

CareQFlow keeps the application release version in several backend and deployment files.

Use the repository helper before building a new release:

```powershell
.\deployment\bump-version.ps1 -Version 0.7.3
```

Replace `0.7.3` with the intended release version when preparing a later release.

The helper updates the controlled version declarations used by the backend, Windows installer, Windows package validation, Windows payload metadata, and Linux release-package defaults.

It intentionally does not replace arbitrary version strings in tests, dependency versions, documentation examples, or historical governance records.

The governance attestation version and governance document revision are independent of the CareQFlow application release version and should not be changed merely because the application version changes.

Review the working tree after changing the release version:

```powershell
git status --short
git diff
```

## Build the Installer Payload

From the repository root, build the locked Caddy candidate with Go 1.27.5 first. The build script verifies module integrity, checks for obsolete crypto packages, and requires a clean binary vulnerability scan. It leaves the source manifests and build evidence in the output directory.

```powershell
$CaddyBuild = Join-Path $env:LOCALAPPDATA "CareQFlowSecurity\release-caddy-$(Get-Date -Format yyyyMMdd-HHmmss)"
.\deployment\caddy\build-verified.ps1 -OutputDirectory $CaddyBuild -Target windows
$Caddy = Join-Path $CaddyBuild "caddy.exe"
$CaddyHash = (Get-Content (Join-Path $CaddyBuild "sha256.txt") -Raw).Trim()
```

Then build the payload:

```powershell
.\deployment\windows\installer\build-payload.ps1 `
    -EmbeddedPythonArchive "local_installer_assets\python-3.14.10-embed-amd64.zip" `
    -CaddyExecutablePath $Caddy `
    -CaddyExecutableSha256 $CaddyHash
```

The default output directory is:

```text
build\windows\payload
```

The payload contains the files that Inno Setup packages into the installer EXE.

If a previous payload exists and should be replaced, run without `-KeepExisting`. The script removes and rebuilds the payload by default.

To force vendor downloads again:

```powershell
.\deployment\windows\installer\build-payload.ps1 `
    -EmbeddedPythonArchive "local_installer_assets\python-3.14.10-embed-amd64.zip" `
    -CaddyExecutablePath $Caddy `
    -CaddyExecutableSha256 $CaddyHash `
    -ForceVendorDownload
```

## Compile the Installer EXE

After building the payload, compile the Inno Setup script:

```powershell
& "C:\Program Files\Inno Setup 7\ISCC.exe" ".\deployment\windows\installer\CareQueue.iss"
```

The default output is:

```text
build\windows\installer\CareQFlow-Setup-0.7.3.exe
```

The exact filename follows the version configured in `CareQueue.iss`.

## Run the Packaged Installer

Run the compiled installer:

```powershell
.\build\windows\installer\CareQFlow-Setup-0.7.3.exe
```

If PowerShell requires an explicit invocation path:

```powershell
& ".\build\windows\installer\CareQFlow-Setup-0.7.3.exe"
```

The installer requires administrator elevation because it installs services and writes to protected directories.

## First-Time Admin and Governance Setup

CareQFlow does not provide public account registration.

After a packaged Windows installation completes, the installer can launch the first-time Admin setup window:

```text
CareQueue-AdminSetup.ps1
```

The setup window calls the local CareQFlow API over loopback:

```text
http://127.0.0.1:8000/api/security/setup-initial-admin/status
http://127.0.0.1:8000/api/security/setup-initial-admin
```

The setup window creates the first Admin without passing the password through command-line arguments.

The first-time setup endpoint is available only while no users exist. After any user exists, the backend disables the initial Admin setup endpoint and the setup window reports that setup is already complete.

The first Admin password must be at least 12 characters.

After the first Admin signs in through the browser, CareQFlow requires the current organization governance attestation before normal protected application functionality becomes available.

The governance workflow records the organization, deployment mode, accepting Admin, acceptance timestamp, CareQFlow application version, governance attestation version, and governance document revision.

The governance workflow supports organizational accountability. It does not itself execute a Business Associate Agreement, establish HIPAA compliance, or replace required administrative, physical, technical, contractual, or legal safeguards.

## Application Origins

The packaged Windows installer selects the application origin according to the configured network mode.

### Local-only origin

Local-only installations use:

```text
https://careqflow.local
```

### Secure LAN origin

Secure LAN installations use the administrator-selected private IPv4 address as the client-facing network origin.

Example:

```text
https://192.168.1.25
```

The actual address depends on the host network.

Secure LAN installations also preserve:

```text
https://careqflow.local
```

for convenient access on the CareQFlow host and on enrolled Windows clients.

Application origins must use HTTPS on port 443 and must not contain a path, credentials, query string, or fragment.

Invalid examples include:

```text
http://careqflow.local
https://careqflow.local/app
https://user@careqflow.local
https://careqflow.local?mode=prod
```

Do not use `https://localhost` for production access.

## Private Hostname Configuration

The CareQFlow host always maintains the local mapping:

```text
127.0.0.1 careqflow.local
```

This allows the server itself to use:

```text
https://careqflow.local
```

even when Secure LAN mode is enabled.

In Secure LAN mode, enrolled Windows client devices can also use the friendly hostname:

```text
https://careqflow.local
```

The client onboarding process maps that hostname to the administrator-selected CareQFlow server address.

For example, if the administrator selected:

```text
192.168.1.25
```

the client mapping becomes:

```text
192.168.1.25 careqflow.local
```

The mapping is generated from the selected application origin. CareQFlow does not hardcode a particular private IP address.

Do not add duplicate or conflicting `careqflow.local` entries manually.

## Secure LAN Client Onboarding

A Secure LAN installation exports a Windows client trust package under:

```text
C:\ProgramData\CareQueue\ClientTrust
```

The package contains:

```text
CareQFlow-Root-CA.crt
CLIENT-ONBOARDING.txt
Install-CareQFlowClientTrust.ps1
SHA256SUMS.txt
```

The package contains the public CareQFlow certificate authority certificate and onboarding utilities. It does not contain the CareQFlow backend, database, or private CA key.

Copy the entire `ClientTrust` folder to an approved Windows client using a trusted method.

Before installing the certificate, independently verify the SHA-256 certificate fingerprint with the CareQFlow administrator.

Follow the command generated in:

```text
CLIENT-ONBOARDING.txt
```

The generated command:

- Verifies the supplied certificate fingerprint.
- Installs the verified CareQFlow root certificate into the Local Machine trusted root store.
- Uses the administrator-selected Secure LAN origin.
- Adds or updates the client's `careqflow.local` hostname mapping.
- Flushes the Windows DNS client cache.
- Can be rerun safely when the certificate is already trusted.

After onboarding, an approved Windows client should be able to use both:

```text
https://careqflow.local
https://<selected-private-ip>
```

Both addresses connect to the same CareQFlow host and the same authoritative SQLCipher database.

A client device does not need a separate CareQFlow installation.

If the CareQFlow server's private IPv4 address changes, regenerate the onboarding package through the supported installer or repair workflow and rerun client onboarding so the hostname mapping reflects the new address.

## Development Environment Files

Vite environment files can change the API URL baked into the production frontend.

A development file may contain:

```env
VITE_AUTHSTATUS_API_BASE_URL=http://localhost:8000
```

For local development, prefer:

```text
frontend\.env.development.local
```

Do not leave a development override in a general `.env` file and assume it will be safe for production.

The payload builder and production installer include safeguards for production frontend builds, but the source tree should still be reviewed before packaging.

The production frontend should make same-origin requests such as:

```text
https://careqflow.local/api/security/me
```

It should not call:

```text
http://localhost:8000/api/security/me
```

## Validate an Installation

After installing, verify both services:

```powershell
Get-Service CareQueueApi, CareQueueCaddy |
Select-Object Name, Status, StartType
```

Expected service status after a normal install:

```text
Running
```

Check the loopback API health endpoint:

```powershell
Invoke-RestMethod `
    -Method Get `
    -Uri "http://127.0.0.1:8000/api/health" `
    -TimeoutSec 5
```

Check first-time setup status:

```powershell
Invoke-RestMethod `
    -Method Get `
    -Uri "http://127.0.0.1:8000/api/security/setup-initial-admin/status" `
    -TimeoutSec 5
```

Open the application through the approved HTTPS origin.

For local-only installations:

```text
https://careqflow.local
```

For Secure LAN installations, verify both on the CareQFlow host:

```text
https://careqflow.local
https://<selected-private-ip>
```

Then verify from at least one enrolled client:

```text
https://careqflow.local
https://<selected-private-ip>
```

Confirm:

- The login page loads over HTTPS.
- First-time Admin setup works when no users exist.
- Existing Admin setup is blocked after a user exists.
- Login succeeds.
- The governance attestation appears when the current organization attestation has not yet been completed.
- Only an Admin can accept the organization governance attestation.
- Normal protected application access unlocks after governance acceptance.
- Dashboard loads.
- Authorization queue loads.
- Logout succeeds.

Service status alone does not prove the full application is healthy. Verify the HTTPS endpoint and login workflow.

## Installer Logs

The packaged installer engine writes logs under:

```text
C:\ProgramData\CareQueue\Logs\Installer
```

View the newest installer log:

```powershell
$latestLog = Get-ChildItem `
    -Path "$env:ProgramData\CareQueue\Logs\Installer" `
    -Filter "CareQueue-*.log" `
    -ErrorAction SilentlyContinue |
Sort-Object LastWriteTime -Descending |
Select-Object -First 1

$latestLog.FullName

Get-Content `
    -LiteralPath $latestLog.FullName `
    -Tail 240
```

Review logs before sharing them. Do not post production logs publicly without checking for sensitive values, machine names, paths, usernames, operational details, or protected information.

## Service Logs

### API logs

```text
C:\ProgramData\CareQueue\Logs\Api
```

WinSW wrapper log:

```text
C:\ProgramData\CareQueue\Logs\Api\CareQueueApi.wrapper.log
```

Review recent API wrapper entries:

```powershell
Get-Content `
    "C:\ProgramData\CareQueue\Logs\Api\CareQueueApi.wrapper.log" `
    -Tail 100
```

### Caddy logs

```text
C:\ProgramData\CareQueue\Logs\Caddy
```

WinSW wrapper log:

```text
C:\ProgramData\CareQueue\Logs\Caddy\CareQueueCaddy.wrapper.log
```

Review all recent Caddy service logs:

```powershell
Get-ChildItem `
    "C:\ProgramData\CareQueue\Logs\Caddy" `
    -File |
ForEach-Object {
    Write-Host "`n=== $($_.Name) ==="
    Get-Content $_.FullName -Tail 100
}
```

## Service Management

Check status:

```powershell
Get-Service -Name "CareQueueApi", "CareQueueCaddy"
```

Stop in dependency order:

```powershell
Stop-Service -Name "CareQueueCaddy"
Stop-Service -Name "CareQueueApi"
```

Start in dependency order:

```powershell
Start-Service -Name "CareQueueApi"
Start-Service -Name "CareQueueCaddy"
```

Restart both:

```powershell
Stop-Service -Name "CareQueueCaddy"
Restart-Service -Name "CareQueueApi"
Start-Service -Name "CareQueueCaddy"
```

Wait before checking health:

```powershell
Start-Sleep -Seconds 3
```

## Uninstall Behavior

The packaged Uninstall operation removes:

- `CareQueueCaddy` service
- `CareQueueApi` service
- Application files under `C:\Program Files\CareQueue`

The packaged Uninstall operation preserves:

```text
C:\ProgramData\CareQueue
```

After uninstall, verify:

```powershell
Get-Service CareQueueApi, CareQueueCaddy -ErrorAction SilentlyContinue

Test-Path "C:\Program Files\CareQueue"
Test-Path "C:\ProgramData\CareQueue"
Test-Path "C:\ProgramData\CareQueue\Config\carequeue.env"
Test-Path "C:\ProgramData\CareQueue\Data\auth_tracker.sqlcipher.db"
```

Expected after a normal uninstall with existing runtime data:

```text
No service output
False
True
True
True
```

Do not delete `C:\ProgramData\CareQueue` unless the data-retention and backup requirements have been reviewed.

## Fresh Install After Uninstall

Because uninstall preserves ProgramData, a later Install can reuse the preserved production configuration and database.

After reinstalling, verify:

- Services are running.
- The health endpoint responds.
- Existing Admin setup is not offered if users already exist.
- Existing login credentials still work.
- Existing governance attestation history is still present.
- Existing authorization data is still present.

## Lower-Level PowerShell Scripts

The packaged installer is the normal private Windows installation path.

The lower-level PowerShell scripts remain useful for development, troubleshooting, and direct validation of installer modes.

The lower-level installer engine is:

```text
deployment/windows/installer/invoke-install.ps1
```

Direct mode example:

```powershell
powershell.exe `
    -NoProfile `
    -NonInteractive `
    -ExecutionPolicy Bypass `
    -File ".\build\windows\payload\deployment\windows\installer\invoke-install.ps1" `
    -Mode Repair `
    -ApplicationOrigin "https://careqflow.local" `
    -PayloadDirectory ".\build\windows\payload" `
    -InstallDirectory "C:\Program Files\CareQueue" `
    -DataDirectory "C:\ProgramData\CareQueue"
```

For direct Uninstall, `-ApplicationOrigin` is not required.

Direct Rollback uses the same installer engine with `-Mode Rollback`. Use it only when a supported failed-upgrade recovery record exists. The packaged Inno installer is preferred because it exposes Rollback only when an eligible recovery state is detected.

The older production script remains available:

```text
deployment/windows/install-production.ps1
```

Prefer the packaged installer for normal release validation because it exercises the same path an end user will run.

## Backup Task

CareQFlow includes scripts for encrypted backup operation and scheduled backup task management:

```text
deployment/windows/run-backup.ps1
deployment/windows/install-backup-task.ps1
deployment/windows/remove-backup-task.ps1
```

Install the scheduled backup task only after confirming the production installation, runtime paths, retention policy, and recovery responsibilities.

Existing backup files should be protected and recovery-tested according to the backup and recovery guide.

## Clean-Machine Validation

Before treating a Windows installer build as stable, validate it on a clean machine or clean VM that has not previously hosted CareQFlow.

At minimum, test:

- Fresh install on a clean Windows 11 VM
- First-time Admin setup with no existing users
- Browser access to `https://careqflow.local`
- Secure LAN access from an approved second Windows device when Secure LAN mode is enabled
- Client certificate trust and friendly-hostname onboarding when Secure LAN mode is enabled
- Direct HTTPS access through the administrator-selected private IPv4 address when Secure LAN mode is enabled
- Governance attestation after first Admin login
- Login and logout
- TOTP MFA enrollment and login
- Remembered-device MFA behavior
- Single-session invalidation
- Inactivity timeout behavior
- Basic authorization workflow
- Reboot and service auto-start
- Scheduled backup behavior
- Repair
- Upgrade over an existing install
- Failed-upgrade recovery asset creation
- Rollback availability only after an eligible failed upgrade
- End-to-end rollback of application, database, services, and installed-version metadata
- Post-rollback health validation
- Uninstall with ProgramData preserved
- Fresh install after uninstall using preserved data

When Windows 10 remains an intended target, repeat the applicable validation matrix on a clean supported Windows 10 VM.

Local developer-machine success is useful, but it does not replace clean-machine testing.

## Troubleshooting

### Installer shows only Install

This is expected when CareQFlow is not currently installed.

The Upgrade, Repair, and Uninstall options appear only when the installer detects an existing installation under:

```text
C:\Program Files\CareQueue
```

The detection checks for required installed files such as:

```text
backend\authstatus_api
frontend\dist\index.html
runtime\python\python.exe
vendor\caddy\caddy.exe
```

Rollback is different: it appears only when CareQFlow is installed and an eligible failed-upgrade recovery record exists under:

```text
C:\ProgramData\CareQueue\Recovery\Upgrades
```

A normal healthy installation with no failed upgrade recovery should not show Rollback.

### Installer says CareQFlow is already installed

Use the operation page to choose the appropriate available operation:

```text
Upgrade existing installation
Repair existing installation
Roll back most recent failed upgrade
Uninstall CareQFlow
```

Rollback appears only when an eligible failed-upgrade recovery record exists.

Install mode is only for a machine where CareQFlow is not already installed.

### Rollback option does not appear

A missing Rollback option is expected when there is no eligible failed-upgrade recovery record.

Check the upgrade recovery directory:

```powershell
Get-ChildItem `
    "C:\ProgramData\CareQueue\Recovery\Upgrades" `
    -Filter "upgrade-*.json" `
    -ErrorAction SilentlyContinue |
Sort-Object LastWriteTime -Descending |
Select-Object Name, Length, LastWriteTime
```

Do not create or edit a recovery record manually just to make the Rollback option appear.

If an upgrade failed but no eligible recovery record exists, review the installer log and preserve the current application, database, backups, and recovery directories before taking additional state-changing action.

### Rollback fails

Review the newest installer log first:

```text
C:\ProgramData\CareQueue\Logs\Installer
```

Also preserve:

```text
C:\ProgramData\CareQueue\Recovery\Upgrades
C:\ProgramData\CareQueue\Recovery\Applications
C:\ProgramData\CareQueue\Recovery\FailedApplications
C:\ProgramData\CareQueue\Backups
```

Do not delete failed-application archives, recovery records, or verified pre-upgrade backups while the rollback state is under investigation.

If the recovery record reached `rollback_activated` but not `rollback_completed`, treat the installation as a recovery incident: confirm service state, preserve logs and recovery assets, and review the database and health-check results before attempting another operation.

### First-time Admin setup says setup is already complete

This means at least one user already exists in the production database.

Use the existing Admin account to sign in and manage users.

If the Admin password is lost, use the approved password reset or recovery procedure. Do not delete production data to reopen first-time setup unless the deployment is disposable and has no retained data requirements.

### Production frontend calls `localhost:8000`

Symptom:

Browser requests use:

```text
http://localhost:8000/api/...
```

instead of:

```text
https://careqflow.local/api/...
```

Cause:

A Vite development API override was included in the production build.

Check frontend environment files:

```powershell
Get-ChildItem `
    ".\frontend" `
    -Force `
    -File `
    -Filter ".env*"
```

Inspect only API URL lines:

```powershell
Get-ChildItem `
    ".\frontend" `
    -Force `
    -File `
    -Filter ".env*" |
ForEach-Object {
    Write-Host "`n=== $($_.Name) ==="

    Select-String `
        -Path $_.FullName `
        -Pattern "VITE_AUTHSTATUS_API_BASE_URL|VITE_API_BASE_URL"
}
```

Keep development configuration in:

```text
frontend\.env.development.local
```

Then rebuild the payload and installer.

### `/api/security/me` returns 401 before login

This is expected when no active session exists.

The frontend uses that request to check whether the browser is already authenticated.

After successful login, authenticated session checks should succeed.

### API service remains `StartPending`

Wait briefly:

```powershell
Start-Sleep -Seconds 3

Get-Service -Name "CareQueueApi"
```

If it stops, inspect:

```text
C:\ProgramData\CareQueue\Logs\Api
```

### Caddy service starts and then stops

Inspect:

```text
C:\ProgramData\CareQueue\Logs\Caddy
```

Common causes include:

- Port 443 is already in use.
- The installed Caddyfile is invalid.
- Caddy cannot access its runtime directory.
- Another service is holding a required port.
- The service XML does not match the installed path.

Validate the installed Caddyfile with the packaged Caddy executable:

```powershell
& "C:\Program Files\CareQueue\vendor\caddy\caddy.exe" `
    validate `
    --config "C:\Program Files\CareQueue\deployment\windows\Caddyfile" `
    --adapter caddyfile
```

Expected final line:

```text
Valid configuration
```

### Caddy cannot bind port 80

The current Caddyfile disables automatic HTTP redirects:

```caddyfile
auto_https disable_redirects
```

Confirm the installed Caddyfile contains the global options block.

### Browser reports an untrusted certificate

Confirm the Caddy root certificate exists:

```powershell
Test-Path `
    "C:\ProgramData\CareQueue\Caddy\Data\caddy\pki\authorities\local\root.crt"
```

Import it into:

```text
Cert:\LocalMachine\Root
```

Close and reopen the browser after importing when necessary.

### CareQFlow hostname does not resolve

Check:

```powershell
ping careqflow.local
```

Confirm the hosts file contains:

```text
127.0.0.1 careqflow.local
```

For network deployments, confirm internal DNS.

### Production CORS validation rejects the origin

The current production configuration rejects local development hosts such as `localhost`.

Use an approved private hostname and ensure the environment file contains a matching origin:

```env
AUTHSTATUS_CORS_ORIGINS=["https://careqflow.local"]
```

Do not paste other environment values while checking this line.

### Access denied reading `carequeue.env`

Run the installer from PowerShell as Administrator.

Inspect permissions without printing file contents:

```powershell
icacls.exe `
    "C:\ProgramData\CareQueue\Config\carequeue.env"
```

Do not weaken permissions broadly to make troubleshooting easier.

The production environment should be readable only by the approved service context and authorized administrators.

### Health endpoint works but login fails

Check:

- The browser is using `https://careqflow.local`.
- The production frontend uses same-origin `/api` requests.
- The user was created against the production database.
- The account is active.
- The password is correct.
- The account is not temporarily locked.
- The account role is valid.
- Required MFA can be completed.
- Cookies are enabled.
- The system clock is correct.
- The browser is not blocking the private certificate.
- API and Caddy logs do not show a startup or session error.

A user created against the development `.env` and development database will not automatically exist in the production database.

### Login succeeds but CareQFlow shows governance setup

This is expected when the current organization governance attestation has not yet been completed.

An Admin must complete the current governance attestation before normal protected application functionality becomes available.

Non-Admin users cannot accept the organization-level attestation.

A new CareQFlow application release does not automatically require re-attestation. Re-attestation is required when the required governance attestation version changes, when the required governance document revision changes, or when no current attestation exists.

## Production Database Is a Separate Instance

The production installation uses the database configured in:

```text
C:\ProgramData\CareQueue\Config\carequeue.env
```

The default installed database lives under:

```text
C:\ProgramData\CareQueue\Data
```

It is separate from a development database under the repository.

Creating the first production Admin writes that user to the production database.

Development data is not copied automatically.

Do not copy a development database into production without a reviewed migration and encryption procedure.

## Security Checklist

Before using CareQFlow with sensitive information, confirm:

- The application is accessed only through approved HTTPS.
- The API remains bound to loopback.
- The hostname resolves only where intended.
- The Caddy root certificate is trusted only on approved systems.
- The production environment file is restricted.
- Runtime directories are restricted.
- The deployed SQLCipher database has been verified as encrypted.
- Production encryption keys are backed up securely.
- Backup keys are stored separately from backups.
- Encrypted backup procedures are configured and tested.
- Restoration has been tested.
- Service logs are protected and reviewed.
- Windows and dependencies are patched.
- Access is limited to approved individual users.
- Admin access is limited to users who require it.
- MFA policy and account-recovery procedures are defined.
- User removal and password-reset procedures exist.
- The current governance attestation has been completed by an authorized Admin.
- Required BAAs and other agreements have been executed separately where applicable.
- Real data is not used in public screenshots, issues, tests, or demonstrations.
- Incident response and recovery responsibilities are documented.
- Legal and compliance review is complete.

## Files Used by This Deployment

The main Windows deployment files are:

```text
deployment/windows/
├── Caddyfile
├── CareQueue-AdminSetup.ps1
├── CareQueueApi.xml
├── CareQueueCaddy.xml
├── install-production.ps1
├── install-api-service.ps1
├── install-caddy-service.ps1
├── remove-api-service.ps1
├── remove-caddy-service.ps1
├── run-api.ps1
├── install-backup-task.ps1
├── remove-backup-task.ps1
├── run-backup.ps1
├── uninstall-production.ps1
└── installer/
    ├── CareQueue.iss
    ├── build-payload.ps1
    ├── build-python-runtime.ps1
    ├── build-vendor-assets.ps1
    ├── build-wheelhouse.ps1
    ├── invoke-install.ps1
    └── vendor-assets.json
```

The exact source files in the current repository remain authoritative. Review them before modifying paths, service accounts, ports, certificate behavior, installer modes, rollback behavior, recovery paths, or release packaging.

### Windows service isolation verification

Production installations use separate virtual service accounts,
`NT SERVICE\CareQueueApi` and `NT SERVICE\CareQueueCaddy`. Application files
are administrator-owned and read-only to the services. Backend configuration
and database storage are restricted to the API identity, TLS storage to the
Caddy identity, and installer recovery files and logs to administrators and
SYSTEM. The scheduled encrypted backup task uses Local Service with a task-specific SID and only SeChangeNotifyPrivilege. The shared Local Service SID is not granted access to application secrets. The task SID can read the application and production configuration and modify the database and backup directories for SQLCipher locking and backup creation; it has no access to TLS, restores or privileged recovery directories. Scheduled execution creates and verifies a backup without pruning, because the task cannot read the protected pending-recovery manifest. Retention cleanup remains available when creating a backup in the administrator interface or running the backup runner from an elevated maintenance session. Monitor backup disk space until authorized retention is performed. Installer completion requires successful execution of the restricted backup task, not just task registration. Elevated manual maintenance remains supported. The fixed task name is required for the ACL policy. Caddy's
administration API is disabled; restart the service for configuration changes.

Run the packaged verifier launcher in an elevated, native 64-bit Windows PowerShell session
for an installation using the default application and data paths:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\Program Files\CareQueue\deployment\windows\Invoke-CareQFlowVerifierAsSystem.ps1'
```

The launcher copies the installed verifier and its security helper into a temporary
administrator/SYSTEM-only directory and runs the verifier in a temporary SYSTEM
scheduled task. It reports the results and exit code and removes the task and staging
directory. Use only trusted packaged scripts. The launcher does not change service
accounts, group memberships, production ACLs or the backup schedule. Direct elevated
execution of the verifier may be unable to open other service process tokens; such
inspection errors are failures to verify, not evidence of an access violation.
A successful verification requires zero failed checks and exit code zero. The launcher
uses the default installation paths; for non-default paths the verifier supports
explicit `-InstallDirectory` and `-DataDirectory` arguments when run in a trusted
SYSTEM maintenance session.

Take a VM snapshot or an independently recoverable backup before migrating an
existing installation. Rollback to a release without service isolation is
blocked. A failed permission migration may leave services stopped and backup
scheduling disabled; use a hardened repair or restore the VM snapshot rather
than weakening the ACLs or reverting to LocalSystem.
