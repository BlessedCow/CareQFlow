# CareQFlow Command Reference

<details>
<summary>On this page</summary>

- [Local Development](#local-development)
- [Start the Backend Development Server](#start-the-backend-development-server)
- [Start the Frontend Development Server](#start-the-frontend-development-server)
- [Stop Local Development Servers](#stop-local-development-servers)
- [Running Development and Installed Services](#running-development-and-installed-services)
- [Create a Development Admin User](#create-a-development-admin-user)
- [Backend Tests](#backend-tests)
- [Ruff](#ruff)
- [Backend Security Checks](#backend-security-checks)
- [Frontend Tests and Build](#frontend-tests-and-build)
- [Full Local Validation](#full-local-validation)
- [Release Version](#release-version)
- [Build the Frontend for Packaging](#build-the-frontend-for-packaging)
- [Build the Windows Installer Payload](#build-the-windows-installer-payload)
- [Compile the Windows Installer](#compile-the-windows-installer)
- [Validate the Windows Release Package](#validate-the-windows-release-package)
- [Run the Windows Installer](#run-the-windows-installer)
- [Installed Windows Services](#installed-windows-services)
- [Installed Windows Application](#installed-windows-application)
- [First-Time Admin Setup on Windows](#first-time-admin-setup-on-windows)
- [Windows Installer Logs](#windows-installer-logs)
- [Verify Packaged Browser Security Headers](#verify-packaged-browser-security-headers)
- [Generate a Windows Installer Checksum](#generate-a-windows-installer-checksum)
- [Direct Windows Installer Engine Validation](#direct-windows-installer-engine-validation)
- [Windows Upgrade Recovery Records](#windows-upgrade-recovery-records)
- [Windows Backup Commands](#windows-backup-commands)
- [Build the Linux Release Package](#build-the-linux-release-package)
- [Extract a Linux Release Package](#extract-a-linux-release-package)
- [Install CareQFlow on Linux](#install-careqflow-on-linux)
- [Upgrade CareQFlow on Linux](#upgrade-careqflow-on-linux)
- [Repair CareQFlow on Linux](#repair-careqflow-on-linux)
- [Roll Back a Failed CareQFlow Upgrade on Linux](#roll-back-a-failed-careqflow-upgrade-on-linux)
- [Uninstall CareQFlow on Linux](#uninstall-careqflow-on-linux)
- [Linux Service Status](#linux-service-status)
- [Linux Logs](#linux-logs)
- [Linux Health Checks](#linux-health-checks)
- [Linux First-Time Admin Setup](#linux-first-time-admin-setup)
- [Common Development and Production URLs](#common-development-and-production-urls)
- [Common Windows Paths](#common-windows-paths)
- [Common Linux Paths](#common-linux-paths)
- [Review Release Licensing](#review-release-licensing)
- [Git Review Commands](#git-review-commands)
- [Do Not Commit Local Artifacts](#do-not-commit-local-artifacts)

</details>

This reference collects commonly used commands for CareQFlow development, testing, packaging, release preparation, and installed-service validation.

Run commands from the repository root unless a section says otherwise.

Examples use PowerShell for Windows development and packaging tasks. Linux installation commands use Bash.

## Local Development

Local development normally uses separate backend and frontend development servers:

```text
Backend:  http://127.0.0.1:8000
Frontend: http://localhost:5173
```

Both processes must be running to use the development application.

## Start the Backend Development Server

From the repository root:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn authstatus_api.main:create_app --factory --host 127.0.0.1 --port 8000
```

The backend is available at:

```text
http://127.0.0.1:8000
```

Health check:

```powershell
Invoke-RestMethod `
    -Method Get `
    -Uri "http://127.0.0.1:8000/api/health" `
    -TimeoutSec 5
```

Development API documentation:

```text
http://127.0.0.1:8000/docs
http://127.0.0.1:8000/openapi.json
```

Production deployments do not expose the interactive API documentation by default.

## Start the Frontend Development Server

Open a second terminal.

From the repository root:

```powershell
cd frontend
npm run dev
```

The frontend is available at:

```text
http://localhost:5173
```

## Stop Local Development Servers

In each development-server terminal, press:

```text
Ctrl+C
```

Check whether the backend port is still in use:

```powershell
Get-NetTCPConnection `
    -LocalPort 8000 `
    -State Listen `
    -ErrorAction SilentlyContinue
```

Check whether the frontend port is still in use:

```powershell
Get-NetTCPConnection `
    -LocalPort 5173 `
    -State Listen `
    -ErrorAction SilentlyContinue
```

## Running Development and Installed Services

Do not run two API servers on the same port.

The normal development backend and packaged production API both use:

```text
127.0.0.1:8000
```

If the installed Windows services are running and the development backend needs port `8000`, stop the installed services first:

```powershell
Stop-Service CareQueueCaddy
Stop-Service CareQueueApi
```

Restart them when finished:

```powershell
Start-Service CareQueueApi
Start-Service CareQueueCaddy
```

To use a different development backend port:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn authstatus_api.main:create_app --factory --host 127.0.0.1 --port 8001
```

Then configure the frontend development API URL accordingly:

```env
VITE_AUTHSTATUS_API_BASE_URL=http://localhost:8001
```

## Create a Development Admin User

CareQFlow does not provide public registration.

From the repository root, with the backend environment available:

```powershell
python backend\scripts\create_user.py `
    --username "admin@example.invalid" `
    --role "Admin"
```

Available roles:

```text
Admin
UR
Read Only
```

The script prompts for the password without placing it on the command line.

The minimum password length is 12 characters.

A user created against a development database does not automatically exist in a packaged production installation.

## Backend Tests

From the repository root:

```powershell
pytest backend/tests -n auto -q; if ($LASTEXITCODE -eq 0) { ruff check backend/authstatus_api backend/scripts backend/tests --fix } else { throw "Backend tests failed." }
```

For focused tests, substitute the relevant `backend/tests` subdirectory or test file.

## Ruff

The combined command runs Ruff only after pytest succeeds. For a lint-only check:

```powershell
ruff check backend/authstatus_api backend/scripts backend/tests --fix
```

## Backend Security Checks

From the repository root:

```powershell
bandit -r backend\authstatus_api backend\scripts -c backend\pyproject.toml
```

Dependency audit:

```powershell
python -m pip_audit -r backend\requirements.txt
```

## Frontend Tests and Build

From the repository root:

```powershell
Push-Location frontend; try { & .\node_modules\.bin\tsc.cmd --noEmit; if ($LASTEXITCODE -ne 0) { throw "TypeScript validation failed." }; & .\node_modules\.bin\vitest.cmd run; if ($LASTEXITCODE -ne 0) { throw "Frontend tests failed." }; & .\node_modules\.bin\vite.cmd build; if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." } } finally { Pop-Location }
```

Use `npm.cmd ci` from `frontend` to reproduce locked dependencies. For a registry that does not expose npm audit, the official advisory endpoint can be queried without changing the install registry:

```powershell
Push-Location frontend; try { npm.cmd audit --registry=https://registry.npmjs.org/ } finally { Pop-Location }
```

## Full Local Validation

From the repository root, with the backend virtual environment active:

```powershell
pytest backend/tests -n auto -q; if ($LASTEXITCODE -eq 0) { ruff check backend/authstatus_api backend/scripts backend/tests --fix } else { throw "Backend tests failed." }
```

Frontend (after installing locked dependencies):

```powershell
Push-Location frontend; try { & .\node_modules\.bin\tsc.cmd --noEmit; if ($LASTEXITCODE -ne 0) { throw "TypeScript validation failed." }; & .\node_modules\.bin\vitest.cmd run; if ($LASTEXITCODE -ne 0) { throw "Frontend tests failed." }; & .\node_modules\.bin\vite.cmd build; if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." } } finally { Pop-Location }
```

For Linux, use the equivalent commands from the repository root:

```bash
pytest backend/tests -n auto -q && ruff check backend/authstatus_api backend/scripts backend/tests --fix
(cd frontend && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run && ./node_modules/.bin/vite build)
```

Run focused tests during development and full validation before release. Review the working tree after automated fixes.

Run the relevant security scans and `git diff --check` before release.

## Release Version

CareQFlow keeps the application release version in several backend and deployment files.

Use the repository release-version helper rather than editing those locations individually:

```powershell
.\deployment\bump-version.ps1 -Version 0.7.3
```

Replace `0.7.3` with the intended release version when preparing a later release.

The script updates the controlled release-version declarations used by:

- Backend application metadata
- Windows installer metadata
- Windows release validation
- Windows packaged payload metadata
- Linux release-package defaults

It intentionally does not replace arbitrary matching version strings in tests, documentation, dependency versions, or historical governance fixtures.

The governance attestation version and governance document revision are independent of the CareQFlow application version and should not be changed merely because the application release number changes.

Change the required governance metadata deliberately when governance text or required acknowledgments change. A change to either the required attestation version or required document revision causes existing acceptance records that do not match both values to no longer be current.

After a version bump, review:

```powershell
git status --short
git diff
```

## Build the Frontend for Packaging

The packaged Windows and Linux release workflows use the production frontend build. The Android client is built separately with Gradle and connects to the frontend served by a CareQFlow host.

From the repository root:

```powershell
npm --prefix frontend run build
```

The build output is:

```text
frontend/dist
```

## Build the Windows Installer Payload

From the repository root:

```powershell
.\deployment\windows\installer\build-payload.ps1 `
    -EmbeddedPythonArchive ".\local_installer_assets\python-3.14.6-embed-amd64.zip"
```

The default payload output is:

```text
build\windows\payload
```

The embedded Python archive is a local installer asset and should not be committed to source control.

## Compile the Windows Installer

After the Windows payload has been built:

```powershell
& "C:\Program Files\Inno Setup 7\ISCC.exe" `
    ".\deployment\windows\installer\CareQueue.iss"
```

For CareQFlow `0.7.3`, the resulting installer is:

```text
build\windows\installer\CareQFlow-Setup-0.7.3.exe
```

Future releases use the version configured by the release-version tooling.

## Validate the Windows Release Package

The Windows release validator checks the packaged payload and installer.

From the repository root:

```powershell
.\deployment\windows\installer\validate-release-package.ps1
```

The script uses the versioned installer path configured in the release tooling unless another path is explicitly supplied.

Use this validation before publishing the Windows release artifact.

## Run the Windows Installer

For CareQFlow `0.7.3`:

```powershell
.\build\windows\installer\CareQFlow-Setup-0.7.3.exe
```

An explicit invocation path can also be used:

```powershell
& ".\build\windows\installer\CareQFlow-Setup-0.7.3.exe"
```

The installer requires administrator elevation because it installs Windows services and writes to protected locations.

When CareQFlow is not installed, the installer uses the fresh-install flow.

When an existing installation is detected, the installer normally offers:

```text
Upgrade existing installation
Repair existing installation
Uninstall CareQFlow
```

If an eligible failed-upgrade recovery record exists, the installer also offers:

```text
Roll back most recent failed upgrade
```

Rollback is intentionally absent from a healthy installation with no eligible failed-upgrade recovery state.

## Installed Windows Services

Check the service state:

```powershell
Get-Service CareQueueApi, CareQueueCaddy |
    Select-Object Name, Status, StartType
```

Start CareQFlow:

```powershell
Start-Service CareQueueApi
Start-Service CareQueueCaddy
```

Stop CareQFlow:

```powershell
Stop-Service CareQueueCaddy
Stop-Service CareQueueApi
```

The proxy is stopped before the API.

## Installed Windows Application

The packaged private application is available at:

```text
https://careqflow.local
```

Liveness:

```powershell
Invoke-RestMethod `
    -Method Get `
    -Uri "https://careqflow.local/api/health/live" `
    -TimeoutSec 5
```

Readiness:

```powershell
Invoke-RestMethod `
    -Method Get `
    -Uri "https://careqflow.local/api/health/ready" `
    -TimeoutSec 5
```

If the hostname does not resolve:

```powershell
ping careqflow.local
```

Then review the local hosts entry and packaged Caddy configuration.

## First-Time Admin Setup on Windows

The packaged setup utility is installed at:

```text
C:\Program Files\CareQueue\deployment\windows\CareQueue-AdminSetup.ps1
```

Run it manually if necessary:

```powershell
powershell.exe `
    -NoProfile `
    -ExecutionPolicy Bypass `
    -File "C:\Program Files\CareQueue\deployment\windows\CareQueue-AdminSetup.ps1"
```

The setup utility communicates with the loopback-only initial Admin endpoint.

Initial Admin setup is available only while no users exist.

After the first Admin signs in through the browser, the current organization governance attestation must also be completed before normal protected application functionality becomes available.

## Windows Installer Logs

Find the newest installer log:

```powershell
$latestLog = Get-ChildItem `
    -Path "$env:ProgramData\CareQueue\Logs\Installer" `
    -Filter "CareQueue-*.log" `
    -ErrorAction SilentlyContinue |
Sort-Object LastWriteTime -Descending |
Select-Object -First 1

$latestLog.FullName
```

Read the newest installer log:

```powershell
Get-Content `
    -LiteralPath $latestLog.FullName `
    -Tail 240
```

## Verify Packaged Browser Security Headers

After installing or repairing the packaged Windows application:

```powershell
Invoke-WebRequest `
    -Uri "https://careqflow.local" `
    -UseBasicParsing |
Select-Object -ExpandProperty Headers
```

Expected headers include:

```text
Content-Security-Policy
Strict-Transport-Security
X-Content-Type-Options
X-Frame-Options
Referrer-Policy
Permissions-Policy
```

## Generate a Windows Installer Checksum

For CareQFlow `0.7.3`:

```powershell
Get-FileHash `
    -Algorithm SHA256 `
    ".\build\windows\installer\CareQFlow-Setup-0.7.3.exe" |
ForEach-Object {
    "$($_.Hash)  CareQFlow-Setup-0.7.3.exe"
} |
Set-Content `
    -Encoding ASCII `
    ".\build\windows\installer\CareQFlow-Setup-0.7.3.exe.sha256"
```

Verify it:

```powershell
$expectedHash = (
    Get-Content ".\build\windows\installer\CareQFlow-Setup-0.7.3.exe.sha256"
).Split(" ")[0]

$actualHash = (
    Get-FileHash `
        -Algorithm SHA256 `
        ".\build\windows\installer\CareQFlow-Setup-0.7.3.exe"
).Hash

$actualHash -eq $expectedHash
```

Expected result:

```text
True
```

## Direct Windows Installer Engine Validation

Use the packaged installer engine directly only for lower-level installer troubleshooting.

From the repository root:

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

Supported modes:

```text
Install
Upgrade
Repair
Rollback
Uninstall
```

`ApplicationOrigin` is required for Install, Upgrade, Repair, and Rollback.

Use the compiled installer for ordinary release validation. Direct engine invocation is primarily a troubleshooting tool.

For direct Rollback troubleshooting against an installed CareQFlow deployment:

```powershell
powershell.exe `
    -NoProfile `
    -NonInteractive `
    -ExecutionPolicy Bypass `
    -File ".\build\windows\payload\deployment\windows\installer\invoke-install.ps1" `
    -Mode Rollback `
    -ApplicationOrigin "https://careqflow.local" `
    -PayloadDirectory ".\build\windows\payload" `
    -InstallDirectory "C:\Program Files\CareQueue" `
    -DataDirectory "C:\ProgramData\CareQueue"
```

Use direct Rollback only when a supported failed-upgrade recovery record exists. Do not create or edit recovery records manually to force rollback.

## Windows Upgrade Recovery Records

List upgrade recovery records:

```powershell
Get-ChildItem `
    -Path "$env:ProgramData\CareQueue\Recovery\Upgrades" `
    -Filter "upgrade-*.json" `
    -ErrorAction SilentlyContinue |
Sort-Object LastWriteTime -Descending |
Select-Object Name, Length, LastWriteTime
```

Do not edit these records manually.

A failed supported Upgrade may make Rollback available when the referenced pre-upgrade database backup and preserved application archive also validate successfully.

## Windows Backup Commands

Install or refresh the scheduled backup task from an installed deployment:

```powershell
& "C:\Program Files\CareQueue\deployment\windows\install-backup-task.ps1"
```

Run the installed backup helper manually:

```powershell
& "C:\Program Files\CareQueue\deployment\windows\run-backup.ps1"
```

Backup files remain sensitive even when encrypted.

## Build the Linux Release Package

The Linux package requires the production frontend build.

From the repository root:

```powershell
npm --prefix frontend run build
```

Then build the Linux archive:

```powershell
.\deployment\linux\installer\build-payload.ps1 -Version 0.7.3
```

Because the release script also has a version default, after the repository has been bumped to the intended version this can be shortened to:

```powershell
.\deployment\linux\installer\build-payload.ps1
```

For CareQFlow `0.7.3`, the artifact is:

```text
build\linux\installer\CareQFlow-Linux-Setup-0.7.3.tar.gz
```

The build script reports the resulting package path, size, and SHA256 value.

## Extract a Linux Release Package

On the Linux target:

```bash
mkdir carequeue-installer
tar -xzf CareQFlow-Linux-Setup-0.7.3.tar.gz \
  -C carequeue-installer
cd carequeue-installer
```

## Install CareQFlow on Linux

From the extracted release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh install
```

The packaged private origin is:

```text
https://careqflow.local
```

The Linux installer requires root privileges because it installs system packages, writes to protected system directories, creates a service account, installs systemd units, and configures certificate trust.

## Upgrade CareQFlow on Linux

From a newly extracted reviewed release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh upgrade
```

Before upgrading, confirm that a recent verified encrypted backup is available.

## Repair CareQFlow on Linux

From the extracted release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh repair
```

Repair preserves the existing production configuration and data.

## Roll Back a Failed CareQFlow Upgrade on Linux

Rollback requires an eligible failed-upgrade recovery record and the referenced recovery assets.

From an extracted release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh rollback
```

Linux upgrade recovery records are stored under:

```text
/var/lib/carequeue/recovery/upgrades
```

Do not create or edit recovery records manually to force rollback.

After rollback succeeds, verify the API service, Caddy service, backup timer, liveness endpoint, readiness endpoint, and expected previous CareQFlow version.

## Uninstall CareQFlow on Linux

From the extracted release package:

```bash
sudo bash deployment/linux/installer/invoke-install.sh uninstall
```

Review the Linux deployment documentation before uninstalling. The packaged uninstall workflow preserves documented CareQFlow configuration, data, and logs rather than treating uninstall as secure data destruction.

## Linux Service Status

Check the API service:

```bash
sudo systemctl status carequeue-api.service
```

Check the HTTPS service:

```bash
sudo systemctl status carequeue-caddy.service
```

Check the backup timer:

```bash
sudo systemctl status carequeue-backup.timer
```

List the backup timer schedule:

```bash
sudo systemctl list-timers carequeue-backup.timer
```

## Linux Logs

API logs:

```bash
sudo journalctl \
  -u carequeue-api.service \
  --since today
```

HTTPS/Caddy logs:

```bash
sudo journalctl \
  -u carequeue-caddy.service \
  --since today
```

Backup service logs:

```bash
sudo journalctl \
  -u carequeue-backup.service \
  --since today
```

Installer logs are stored under:

```text
/var/log/carequeue/installer/
```

## Linux Health Checks

From the installed Linux host:

```bash
curl --fail --silent --show-error \
  https://careqflow.local/api/health/live
```

Readiness:

```bash
curl --fail --silent --show-error \
  https://careqflow.local/api/health/ready
```

If the local Caddy root has not yet been trusted by the invoking environment, resolve certificate trust rather than permanently disabling TLS verification.

## Linux First-Time Admin Setup

The packaged Linux utility is installed at:

```text
/opt/carequeue/deployment/linux/CareQFlow-AdminSetup.sh
```

Run it manually when initial setup is still available:

```bash
sudo bash /opt/carequeue/deployment/linux/CareQFlow-AdminSetup.sh
```

The utility submits the initial Admin credentials only to the loopback CareQFlow API.

After the first Admin signs in through the browser, the current organization governance attestation must also be completed before normal protected application functionality becomes available.

## Common Development and Production URLs

```text
Development frontend:
http://localhost:5173

Development API:
http://127.0.0.1:8000

Development API documentation:
http://127.0.0.1:8000/docs

Packaged private application:
https://careqflow.local

Packaged API liveness:
https://careqflow.local/api/health/live

Packaged API readiness:
https://careqflow.local/api/health/ready
```

## Common Windows Paths

```text
Installed application:
C:\Program Files\CareQueue

Runtime data:
C:\ProgramData\CareQueue

Installer logs:
C:\ProgramData\CareQueue\Logs\Installer

Admin setup utility:
C:\Program Files\CareQueue\deployment\windows\CareQueue-AdminSetup.ps1
```

## Common Linux Paths

```text
Installed application:
/opt/carequeue

Production configuration:
/etc/carequeue

Production data:
/var/lib/carequeue

Logs:
/var/log/carequeue

Admin setup utility:
/opt/carequeue/deployment/linux/CareQFlow-AdminSetup.sh
```

## Review Release Licensing

Before publishing a release, confirm that the version-specific licensing statements match:

```text
LICENSE
LICENSES/BUSL-1.1.txt
LICENSES/MIT.txt
docs/licensing.md
```

CareQueue `0.4.x` and earlier releases remain under their historical MIT license terms.

CareQueue `0.5.0` introduced Business Source License 1.1 (BSL 1.1), replacing MIT for that release.

Beginning with version `0.6.0`, the project was renamed from CareQueue to CareQFlow. The licensing model remained BSL 1.1.

CareQFlow `0.6.0` and later versions expressly released under BSL 1.1 remain subject to that license until their applicable Change Date.

Do not describe a current BSL release as Open Source before its applicable Change Date.

## Git Review Commands

Review changed files:

```powershell
git status --short
```

Review unstaged changes:

```powershell
git diff
```

Review staged changes:

```powershell
git diff --cached
```

## Do Not Commit Local Artifacts

Before committing, inspect:

```powershell
git status --short
```

Do not commit local runtime, secret, dependency, or build artifacts such as:

```text
.env
frontend/.env.development.local
backend/.venv/
backend/data/
backend/backups/
backend/restores/
frontend/node_modules/
build/
local_backups/
local_config/
local_installer_assets/
local_vobs/
*.db
*.sqlite
*.sqlite3
*.db.enc
*.restored.db
__pycache__/
```

Also do not commit:

- Real patient data
- Production credentials
- Encryption keys
- Authenticator secrets
- MFA codes
- Session tokens
- Remembered-device tokens
- Production environment files
- Private certificates or private keys
