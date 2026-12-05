# Local Development

<details>
<summary>On this page</summary>

- [Development Stack](#development-stack)
- [Development Architecture](#development-architecture)
- [Prerequisites](#prerequisites)
- [Clone the Repository](#clone-the-repository)
- [Repository Layout](#repository-layout)
- [Backend Setup](#backend-setup)
- [Install Backend Dependencies](#install-backend-dependencies)
- [Development Environment File](#development-environment-file)
- [Required Development Keys](#required-development-keys)
- [Recommended Development Configuration](#recommended-development-configuration)
- [Frontend Environment](#frontend-environment)
- [Start the Backend](#start-the-backend)
- [Start the Frontend](#start-the-frontend)
- [Create the First Development User](#create-the-first-development-user)
- [Development Database Initialization](#development-database-initialization)
- [Seed Synthetic Data](#seed-synthetic-data)
- [PDF Intake Development](#pdf-intake-development)
- [Automated Validation](#automated-validation)
- [Packaged Deployment Development Checks](#packaged-deployment-development-checks)
- [Dependency and Build Hardening](#dependency-and-build-hardening)
- [Optional Security Checks](#optional-security-checks)
- [Release Version During Development](#release-version-during-development)
- [API Documentation](#api-documentation)
- [Development CORS](#development-cors)
- [Development Cookies and Sessions](#development-cookies-and-sessions)
- [Stop Development Servers](#stop-development-servers)
- [Reset Local Development Data](#reset-local-development-data)
- [Recreate the Backend Environment](#recreate-the-backend-environment)
- [Recreate Frontend Dependencies](#recreate-frontend-dependencies)
- [Common Problems](#common-problems)
- [Files That Must Remain Local](#files-that-must-remain-local)
- [Before Committing](#before-committing)

</details>

This guide covers setting up and running CareQFlow locally for development and testing.

Development is separate from packaged Windows and Linux deployment. Use this guide when working on source code, running tests, or testing the application with the backend and frontend development servers.

For packaged deployment, see:

- [Windows Deployment](../deployment/windows.md)
- [Linux Deployment](../deployment/linux.md)

For health validation, see [Health Checks](../operations/health-checks.md).

For backup and restore procedures, see [Backup and Recovery](../workflows/backup-and-recovery.md).

## Development Stack

CareQFlow development uses:

- Python and FastAPI for the backend
- React, TypeScript, Vite, and Tailwind for the frontend
- SQLCipher for local data storage
- Separate backend and frontend development servers
- Local application accounts stored in the active development database
- TOTP MFA and remembered-device authentication
- Versioned governance attestation

## Development Architecture

```text
Browser
  |
  | http://localhost:5173
  v
Vite development server
  |
  | API requests
  v
FastAPI
  |
  | http://127.0.0.1:8000
  v
SQLCipher database
```

Packaged production deployment uses a different shape: operating-system services, packaged runtime dependencies, Caddy, and `https://careqflow.local`. Do not use the development server setup as proof that a packaged Windows or Linux release works.

## Prerequisites

Install:

- Git
- Python 3.11 or newer
- Node.js
- npm
- PowerShell on Windows
- A code editor

PowerShell examples in this guide assume Windows development. Equivalent tooling may be used on other supported development systems when the repository dependencies are available.

## Clone the Repository

```powershell
git clone https://github.com/BlessedCow/CareQueue.git CareQFlow
Set-Location CareQFlow
```

Review the checkout:

```powershell
git status --short
```

A clean checkout should not contain environment files, local databases, backups, or real PDFs.

## Repository Layout

```text
CareQFlow/
├── backend/
│   ├── authstatus_api/
│   ├── scripts/
│   ├── tests/
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   └── pyproject.toml
├── frontend/
│   ├── src/
│   ├── package.json
│   └── vite.config.ts
├── deployment/
├── docs/
├── .env.example
└── README.md
```

## Backend Setup

From the repository root:

```powershell
Set-Location backend
```

Create the virtual environment:

```powershell
py -3.14 -m venv .venv
```

When that launcher version is unavailable:

```powershell
python -m venv .venv
```

Activate it:

```powershell
.\.venv\Scripts\Activate.ps1
```

Confirm the interpreter:

```powershell
python --version
python -c "import sys; print(sys.executable)"
```

The executable should come from:

```text
backend\.venv\Scripts\python.exe
```

Do not select a packaged runtime under `build\windows\components\python-runtime` or `build\windows\payload\runtime\python` as the project interpreter. Those paths are build artifacts for installer packaging, not development environments.

### PowerShell Activation Policy

When activation is blocked:

```powershell
Set-ExecutionPolicy `
    -Scope Process `
    -ExecutionPolicy Bypass
```

Then activate again.

Do not weaken the machine-wide policy merely to activate the virtual environment.

## Install Backend Dependencies

With the virtual environment active:

```powershell
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python -m pip install -r requirements-dev.txt
```

## Development Environment File

Copy the example file from the repository root:

```powershell
Copy-Item `
    ".env.example" `
    ".env"
```

The development `.env` belongs at:

```text
CareQFlow\.env
```

It must remain uncommitted.

Do not use production keys or real patient data in development.

## Required Development Keys

CareQFlow uses three separate keys:

```text
AUTHSTATUS_ENCRYPTION_KEY
AUTHSTATUS_SQLCIPHER_KEY
AUTHSTATUS_BACKUP_ENCRYPTION_KEY
```

Generate a Fernet key:

```powershell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Run it separately for:

```text
AUTHSTATUS_ENCRYPTION_KEY
AUTHSTATUS_BACKUP_ENCRYPTION_KEY
```

Use another independent long random value for:

```text
AUTHSTATUS_SQLCIPHER_KEY
```

Do not reuse one key across protection layers.

## Recommended Development Configuration

The required SQLCipher development configuration resembles:

```env
AUTHSTATUS_APP_ENVIRONMENT=development

AUTHSTATUS_ENCRYPTION_KEY=<field-level Fernet key>
AUTHSTATUS_SQLCIPHER_KEY=<independent SQLCipher key>
AUTHSTATUS_BACKUP_ENCRYPTION_KEY=<backup Fernet key>

AUTHSTATUS_DATABASE_PATH=backend/data/auth_tracker.sqlcipher.db
AUTHSTATUS_ALLOW_UNSAFE_DATABASE_PATH=false
AUTHSTATUS_ALLOW_UNSAFE_STORAGE_PATHS=false

AUTHSTATUS_BACKUP_DIRECTORY=backend/backups
AUTHSTATUS_BACKUP_RETENTION_DAYS=90
AUTHSTATUS_BACKUP_MINIMUM_COUNT=5
AUTHSTATUS_RESTORE_DIRECTORY=backend/restores

AUTHSTATUS_CORS_ORIGINS=["http://localhost:5173","http://127.0.0.1:5173"]

AUTHSTATUS_SESSION_COOKIE_SECURE=false
AUTHSTATUS_SESSION_COOKIE_NAME=carequeue_session
AUTHSTATUS_SESSION_INACTIVITY_MINUTES=20
AUTHSTATUS_CSRF_COOKIE_NAME=carequeue_csrf
AUTHSTATUS_TRUSTED_DEVICE_COOKIE_NAME=carequeue_trusted_device
AUTHSTATUS_CSRF_HEADER_NAME=X-CSRF-Token

VITE_AUTHSTATUS_API_BASE_URL=http://localhost:8000
```

Replace placeholders with local values.

Do not commit the completed file.


## Frontend Environment

Prefer:

```text
frontend/.env.development.local
```

with:

```env
VITE_AUTHSTATUS_API_BASE_URL=http://localhost:8000
```

Do not place the localhost override in production frontend environment files.

The production frontend should use same-origin `/api` requests.

## Start the Backend

From `backend` with the virtual environment active:

```powershell
uvicorn `
    authstatus_api.main:create_app `
    --factory `
    --host 127.0.0.1 `
    --port 8000
```

Backend origin:

```text
http://127.0.0.1:8000
```

Use [Health Checks](../operations/health-checks.md#local-development) to verify liveness and readiness.

## Start the Frontend

Open a second terminal.

From `frontend`:

```powershell
npm ci
npm run dev
```

Frontend origin:

```text
http://localhost:5173
```

Use `npm install` instead of `npm ci` only when intentionally changing frontend dependencies.

Do not commit `node_modules`.

## Create the First Development User

CareQFlow has no public registration.

From the repository root with the backend environment active:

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

The password must be at least 12 characters.

After the first Admin exists, create ordinary users through the Admin interface.

When the current governance attestation has not yet been accepted, the first Admin is directed to the governance setup workflow after login. Normal protected application functionality remains unavailable until an Admin completes the current organization attestation.

Packaged Windows and Linux releases also include first-time Admin setup workflows. Those bootstrap tools are part of packaged deployment and are separate from the normal development-server workflow.

## Development Database Initialization

The backend initializes required tables during startup.

Development databases normally appear under:

```text
backend/data/
```

Users are stored in the active database.

Deleting or changing the local database may remove development accounts.

## Seed Synthetic Data

The Faker-based `backend/scripts/seed_dev_auths.py` utility creates synthetic authorization episodes, including review and follow-up scenarios. Install `backend/requirements-dev.txt`, initialize the development database, and confirm the configured database path before running from the repository root:

```powershell
python backend/scripts/seed_dev_auths.py --count 100 --seed 42
```

`--count` sets the maximum number of records; `--seed` controls the random generation. Repeated runs append records. The built-in sample date range is defined in the script and may be historical relative to the current dashboard date filters.

> [!WARNING]
> Use a disposable development or demonstration database only. The `--installed` switch targets the Windows installed environment and must not be used on a live production instance.

## PDF Intake Development

Use synthetic or approved stripped files under:

```text
local_vobs/
```

Inspect from `backend`:

```powershell
python scripts\inspect_pdf_intake.py `
    "..\local_vobs\example.pdf"
```

Include normalized text only when necessary:

```powershell
python scripts\inspect_pdf_intake.py `
    "..\local_vobs\example.pdf" `
    --show-text
```

Do not place real output in public issues, documentation, or screenshots.

See [PDF Intake](../workflows/pdf-intake.md).

## Automated Validation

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

## Packaged Deployment Development Checks

Use these commands when changing installer packaging, service configuration, production startup behavior, or release tooling.

### Windows

Build a fresh Windows payload:

```powershell
.\deployment\windows\installer\build-payload.ps1 `
    -EmbeddedPythonArchive ".\local_installer_assets\python-3.14.10-embed-amd64.zip"
```

Compile the installer:

```powershell
& "C:\Program Files\Inno Setup 7\ISCC.exe" `
    ".\deployment\windows\installer\CareQueue.iss"
```

For CareQFlow `0.7.2`, run:

```powershell
.\build\windows\installer\CareQFlow-Setup-0.7.2.exe
```

Validate the package:

```powershell
.\deployment\windows\installer\validate-release-package.ps1
```

For Windows release builds using the locally compiled, security-updated Caddy executable, supply both the executable path and its verified SHA-256. The vendor builder verifies the supplied executable before staging it. Omit both parameters to retain the official pinned Caddy download behavior.

```powershell
.\deployment\windows\installer\build-payload.ps1 `
    -EmbeddedPythonArchive ".\local_installer_assets\python-3.14.10-embed-amd64.zip" `
    -BuildPythonExecutable ".\backend\.venv\Scripts\python.exe" `
    -CaddyExecutablePath ".\local_installer_assets\caddy-audit\caddy-patched.exe" `
    -CaddyExecutableSha256 "BBC4FC7A3847AD1ADA1F72B83BE91BE820EE5C795BF036FB756FAE04FA786DF4"
```

The checksum above identifies the locally verified Windows Caddy candidate. Other builds must use their own verified checksum.


### Linux

Build the production frontend first:

```powershell
npm --prefix frontend run build
```

Build the Linux release archive:

```powershell
.\deployment\linux\installer\build-payload.ps1 -Version 0.7.2
```

For CareQFlow `0.7.2`, the resulting archive is:

```text
build\linux\installer\CareQFlow-Linux-Setup-0.7.2.tar.gz
```

Local package creation is not sufficient release validation. Test the exact release artifact on clean supported virtual machines before publishing it.

When deployment changes affect Upgrade or Rollback behavior, release validation should also cover:

- Pre-upgrade recovery asset creation
- Failed-upgrade recovery record creation
- Rollback availability only after an eligible failed upgrade
- Previous-application archive checksum validation
- Restoration of the previous application and pre-upgrade database together
- Required service restart after rollback
- Post-rollback liveness and readiness
- Restoration of the expected previous installed-version metadata

Use synthetic data for failed-upgrade and rollback testing.

## Dependency and Build Hardening

Use the pinned dependency declarations, frontend lockfile and release-build workflow as the authoritative source for current package and tool versions. The frontend separates lazy-loaded workspaces, React runtime and PDF worker assets. Validate the final build rather than relying on previous benchmark results.

For Windows packaging, preserve the verified vendor metadata and SHA-256 checks. Review the Go vulnerability scan for the exact Caddy executable included in the package. The release workflow currently allows `GO-2026-5932` (the unmaintained OpenPGP dependency); this exception is not evidence that the finding is resolved or unreachable. A successful build or configuration check does not prove that every dependency finding is resolved.

See [command reference](command-reference.md) and [upgrade validation](../operations/upgrades.md#release-validation-before-deployment).

## Optional Security Checks

Backend:

```powershell
bandit -r authstatus_api scripts -c pyproject.toml
python -m pip_audit -r requirements.txt
```

Frontend:

```powershell
npm audit
```

Review findings before changing dependencies.

## Release Version During Development

When preparing a new release, use the repository version helper:

```powershell
.\deployment\bump-version.ps1 -Version 0.7.2
```

Replace `0.7.2` with the intended application release version when preparing a later release.

The helper updates controlled backend and deployment version declarations without blindly replacing matching strings in tests, dependency versions, documentation examples, or historical governance fixtures.

The governance attestation version and governance document revision are independent of the CareQFlow application version. Do not change either value only because the application release number changes.

Application release licensing is also version-sensitive. CareQueue `0.4.x` and earlier releases retain their historical MIT terms, while CareQueue `0.5.0`, CareQFlow `0.5.0` and later versions expressly released under the current licensing model use Business Source License 1.1 until the applicable Change Date.

Before publishing a release, review:

```text
LICENSE
LICENSES/
docs/licensing.md
```

Do not describe a current BSL release as Open Source before its applicable Change Date.

When governance text or required acknowledgments change, update the governance metadata intentionally. A local acceptance is considered current only when both its attestation version and document revision match the values required by the running application.

Review all changes after a version bump:

```powershell
git status --short
git diff
```

## API Documentation

While the backend is running:

```text
http://127.0.0.1:8000/docs
http://127.0.0.1:8000/openapi.json
```

Most routes require authentication.

State-changing authenticated routes also require CSRF protection.

Use the browser application for normal protected workflows.

## Development CORS

Recommended local origins:

```json
[
  "http://localhost:5173",
  "http://127.0.0.1:5173"
]
```

When Vite uses another port, either free port 5173 or add the actual local origin.

Do not use a wildcard origin with credentialed requests.

## Development Cookies and Sessions

Local development uses:

```env
AUTHSTATUS_SESSION_COOKIE_SECURE=false
```

because the development frontend and backend use HTTP.

Production must use secure HTTPS cookies.

Authenticated sessions use a server-enforced inactivity timeout. The default is:

```env
AUTHSTATUS_SESSION_INACTIVITY_MINUTES=20
```

Supported values range from 5 to 480 minutes.

CareQFlow also uses a separate remembered-device cookie for optional MFA trust:

```env
AUTHSTATUS_TRUSTED_DEVICE_COOKIE_NAME=carequeue_trusted_device
```

Remembered-device state is separate from the authenticated session and does not keep the user signed in.

Do not copy development-only cookie security settings into production.

## Stop Development Servers

Use:

```text
Ctrl+C
```

in each terminal.

When needed, confirm ports are free:

```powershell
Get-NetTCPConnection `
    -LocalPort 8000 `
    -State Listen `
    -ErrorAction SilentlyContinue
```

```powershell
Get-NetTCPConnection `
    -LocalPort 5173 `
    -State Listen `
    -ErrorAction SilentlyContinue
```

## Reset Local Development Data

Stop the backend first.

Confirm the active path in `.env`.

Remove only the intended local file.

SQLCipher example:

```powershell
Remove-Item `
    "backend\data\auth_tracker.sqlcipher.db"
```

Restart the backend to create a new empty database.

This also removes local users stored in that database.

Never run these commands against production paths.

## Recreate the Backend Environment

From `backend`:

```powershell
Deactivate
Remove-Item ".venv" -Recurse -Force
py -3.14 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python -m pip install -r requirements-dev.txt
```

Do not delete `backend/data` while recreating the virtual environment.

## Recreate Frontend Dependencies

From `frontend`:

```powershell
Remove-Item "node_modules" -Recurse -Force
npm ci
```

Do not delete `package-lock.json` as a first troubleshooting step.

## Common Problems

### Backend cannot find `.env`

Confirm:

```text
CareQFlow\.env
```

exists at the repository root.

### Missing encryption key

Confirm all three development keys are present.

Do not paste their values into shared troubleshooting output.

### Database path is rejected

Use the standard local paths:

```text
backend/data
backend/backups
backend/restores
```

Do not enable unsafe paths merely to bypass a typo.

### Frontend cannot reach the backend

Check:

- Backend liveness
- `frontend/.env.development.local`
- API base URL
- CORS origins
- Vite port

### CORS error

Confirm the actual Vite origin appears in `AUTHSTATUS_CORS_ORIGINS`, then restart the backend.

### Login fails after database reset

Create the first Admin again.

A newly initialized database also has no governance attestation history, so the first Admin must complete the current governance setup after login before normal protected application pages become available.

### Login works in development but not production

The environments use separate databases, keys, cookies, origins, governance state, sessions, MFA enrollment, and remembered-device records.

Manage the account and authentication state in the correct environment.

### Backend import fails

From `backend`:

```powershell
python -c "import authstatus_api.main"
```

Check the virtual environment, installed requirements, root `.env`, Python version, and current source errors.

### Frontend dependency or build failure

Run:

```powershell
npm ci
npm test
npm run build
```

Review `package.json` and `package-lock.json` together.

### Ruff changes files

Review the changes, then rerun Ruff and tests.

### Build artifact runtime is locked

If a packaged runtime file under `build\windows` is locked, close any terminal or editor session using it.

In VS Code, select the backend virtual environment interpreter:

```text
backend\.venv\Scripts\python.exe
```

Do not use the packaged runtime as the workspace interpreter.

## Files That Must Remain Local

Do not commit:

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
*.db.enc
*.restored.db
__pycache__/
```

Encrypted backups remain sensitive.

## Before Committing

Review:

```powershell
git status --short
git diff
```

Confirm:

- No environment file is staged
- No database or backup is staged
- No real PDF is staged
- No sensitive screenshot is staged
- No key, credential, MFA secret, or authentication token appears in the changes
- Backend tests passed
- Ruff passed
- Frontend tests passed when relevant
- Frontend build passed when relevant
- Packaged deployment validation passed when deployment files changed
