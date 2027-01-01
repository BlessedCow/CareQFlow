# Architecture

<details>
<summary>On this page</summary>

- [System Overview](#system-overview)
- [Repository Layout](#repository-layout)
- [Frontend Architecture](#frontend-architecture)
- [Backend Architecture](#backend-architecture)
- [API Organization](#api-organization)
- [Authorization Domain](#authorization-domain)
- [Persistence Layer](#persistence-layer)
- [Database and Encryption Boundaries](#database-and-encryption-boundaries)
- [Authentication, MFA, Sessions, and Governance](#authentication-mfa-sessions-and-governance)
- [Audit and Logging](#audit-and-logging)
- [Registered Options](#registered-options)
- [PDF Intake](#pdf-intake)
- [Backup and Recovery](#backup-and-recovery)
- [System and Recovery Operations](#system-and-recovery-operations)
- [Private Windows Deployment](#private-windows-deployment)
- [Linux Deployment](#linux-deployment)
- [Android Client](#android-client)
- [Testing Structure](#testing-structure)
- [Design Principles](#design-principles)
- [Current Limitations](#current-limitations)

</details>

CareQFlow is a local-first utilization review and authorization tracking application. It uses a React and TypeScript frontend, a FastAPI backend, and SQLCipher-backed persistence.

The application is organized around several separate concerns:

- Authorization records and timeline events
- Dashboard analytics and due-date workflows
- Authentication, MFA, sessions, roles, and CSRF protection
- Versioned organization governance attestation
- Registered facilities, insurers, and portal details
- Personal notes, calendar reminders and Admin registered-name review alerts
- Clinical assessments, attached documents, decision snapshots and follow-up lineage
- PDF-assisted intake
- Encrypted storage, backups, and staged recovery
- Tamper-evident audit records and operational logging
- Packaged private Windows and Linux deployment through Caddy and operating-system services
- Native Android client access to a CareQFlow host over HTTPS

CareQFlow is intended for private or controlled deployment. Its technical controls are only one part of operating a system that may handle sensitive healthcare information.

## System Overview

In private production use, requests follow this path:

```mermaid
flowchart TD
    Client[Browser or Android client] -->|HTTPS| Caddy[Caddy reverse proxy]
    Caddy -->|Static assets| UI[React frontend]
    Caddy -->|API on loopback| API[FastAPI]
    API --> Domains[Domain services and repositories]
    Domains --> DB[(SQLCipher database)]
    Domains --> PDF[Isolated PDF extraction worker]
    DB --> Backup[Encrypted backup files]
```

The browser communicates only with the HTTPS application origin. The FastAPI server remains bound to the loopback interface and is not intended to be exposed directly.

For local development, the frontend and backend normally run separately:

```text
React development server
http://localhost:5173
        |
        | API requests
        v
FastAPI development server
http://127.0.0.1:8000
```

The frontend uses a configured API base URL during development. Production builds use same-origin `/api` requests through Caddy.

## Repository Layout

The main areas of the repository are:

```text
CareQFlow/
├── backend/
│   ├── authstatus_api/     # API, domains, persistence, security, and operations
│   ├── scripts/            # Administrative and recovery utilities
│   └── tests/              # Backend tests organized by domain
├── frontend/
│   └── src/                # React application
├── deployment/
│   ├── windows/            # Installer, services, Caddy, and scheduled backups
│   ├── linux/              # Release packaging, installer, Caddy, and systemd services
│   └── android/            # Native Android client for HTTPS access to a CareQFlow host
├── docs/                   # Longer workflow and operating documentation
├── README.md
├── ARCHITECTURE.md
├── SECURITY.md
└── ROADMAP.md
```

The repository avoids placing all backend behavior in one module. Most persistence and workflow logic lives in domain-specific packages.

## Frontend Architecture

Workspace components are loaded on demand where appropriate. React runtime and PDF processing assets are split from the main application bundle. Filtering, sorting and event derivation reuse in-memory results until their input data changes; sensitive records are not persisted in browser storage by these optimizations.

The frontend is located under:

```text
frontend/src/
```

Its main areas are:

```text
src/
├── api/
├── components/
├── hooks/
├── pages/
├── types/
├── utils/
├── App.tsx
└── main.tsx
```

### Application shell and routing

`App.tsx` coordinates the top-level application state. It is responsible for:

- Restoring the current authenticated session
- Tracking the signed-in user and role
- Loading and resolving governance status
- Preventing normal protected workflows until required governance setup is complete
- Clearing protected data after logout or session expiration
- Loading authorization records after authentication and governance prerequisites are satisfied
- Coordinating page navigation
- Passing user permissions into page and component workflows
- Managing session expiration and cross-tab session behavior

The application shell provides primary navigation, user context, theme controls, and logout access.

### API layer

The frontend API layer is under:

```text
frontend/src/api/
```

It contains clients for:

- Authentication, MFA, remembered-device, and session operations
- Governance status, acceptance, and history
- Authorization records
- Authorization timeline events
- Registered options
- PDF intake
- Backup and system operations where exposed to the frontend

The shared client:

- Sends browser credentials with authenticated requests
- Adds the CSRF token header to state-changing requests
- Uses a configurable development API base URL
- Uses same-origin requests when no override is present

The raw session token is not stored in frontend state or local storage. Authentication is handled through browser cookies.

### Pages and components

Top-level screens are under:

```text
frontend/src/pages/
```

These pages compose the main workflows, including:

- Dashboard
- Authorization queue
- Calendar
- Settings
- User administration
- Audit review

Reusable interface and workflow components are under:

```text
frontend/src/components/
```

These include forms, filters, data tables, charts, authorization detail views, timeline controls, PDF intake review, login and MFA screens, password-change screens, governance setup, and session timeout controls.

### Hooks and local preferences

Reusable state and workflow logic lives under:

```text
frontend/src/hooks/
```

Hooks manage areas such as:

- Authorization form state
- Authorization filtering
- Record selection
- Timeline events
- Mutations
- Registered options
- PDF intake previews
- Dashboard presentation
- Session activity and timeout behavior

Only non-sensitive interface preferences should be stored in browser persistence.

## Backend Architecture

The backend is located under:

```text
backend/authstatus_api/
```

The main package layout is:

```text
authstatus_api/
├── audit/
├── authorizations/
├── backups/
├── database_encryption/
├── governance/
├── observability/
├── pdf_intake/
├── persistence/
├── registered_options/
├── routers/
├── security/
├── system/
├── crypto.py
├── errors.py
├── main.py
├── schemas.py
└── settings.py
```

### Application startup

`main.py` creates the FastAPI application.

At startup it:

- Loads validated settings
- Configures application logging
- Registers CORS behavior
- Registers centralized exception handlers
- Initializes the database schema
- Registers API routers
- Exposes health and readiness endpoints

The application exposes:

```text
/api/health
/api/health/live
/api/health/ready
```

The liveness endpoint reports that the process is running. The readiness endpoint also checks that the configured database can be queried.

### Configuration

`settings.py` centralizes environment-based configuration.

It validates areas such as:

- Application environment
- Database path
- Database encryption mode
- Field-level encryption key
- SQLCipher key
- Backup encryption key
- Backup and restore locations
- CORS origins
- Session cookie settings
- Storage path safety

Production validation is intentionally stricter than development validation. Placeholder secrets, unsafe origins, and unexpected storage paths are rejected unless an explicit deployment setting permits them.

Secrets are supplied through environment variables or the production environment file. They are not intended to be committed to the repository.

## API Organization

Some domains expose routers directly from their package, while general application routers remain under:

```text
backend/authstatus_api/routers/
```

The API is divided into the following main areas:

- Security, MFA, trusted devices, and session management
- Governance status, acceptance, and history
- Authorization records and timeline events
- Dashboard analytics
- Registered facilities, insurers, and portal details
- PDF intake
- Backups
- System and recovery operations

Routers are kept relatively thin. Validation, persistence, encryption, and workflow behavior are handled by domain modules where practical.

## Authorization Domain

Authorization logic is under:

```text
backend/authstatus_api/authorizations/
```

Important responsibilities include:

- Creating, reading, updating, and deleting authorization records
- Managing authorization timeline events
- Calculating dashboard and workload summaries
- Mapping database rows into API responses
- Deriving workflow state
- Encrypting selected sensitive fields before persistence
- Decrypting selected fields for authorized responses
- Keeping SQL definitions separate from request handling

The authorization domain contains fixed SQL and controlled query construction rather than accepting arbitrary table or column input from requests.

## Persistence Layer

Authorization history, clinical assessment, document and decision-snapshot retrieval use targeted indexes. Metadata reads exclude encrypted PDF contents; aggregate summaries select only required non-identity fields. See [database migrations](docs/development/database-migrations.md).

Shared persistence code is under:

```text
backend/authstatus_api/persistence/
```

It is responsible for:

- Opening SQLCipher connections
- Applying the configured SQLCipher key
- Resolving approved data paths
- Initializing tables and indexes
- Coordinating schema migrations

Domain packages define their own tables where practical. This keeps authorization, security, governance, audit, registered-option, and backup concerns separate while still using the same database connection layer.

## Database and Encryption Boundaries

CareQFlow uses more than one encryption layer.

### Database encryption

CareQFlow requires SQLCipher for application database storage. The database file is encrypted at rest using the configured SQLCipher key. Plain SQLite is not a supported CareQFlow runtime database mode.

### Field-level encryption

Selected sensitive authorization fields are encrypted before they are written to the database. This uses a separate field-level encryption key.

Field-level encryption is independent of SQLCipher. CareQFlow uses both layers:

```text
Sensitive field
  |
  | Field-level encryption
  v
Encrypted value
  |
  | Stored inside SQLCipher database
  v
Encrypted database file
```

This separation limits the impact of a single exposed key and keeps sensitive-field handling explicit in the authorization domain.

### Backup encryption

Backups use a separate backup encryption key. The active database key and the backup key serve different purposes and should be stored and managed separately.

## Authentication, MFA, Sessions, and Governance

Authentication behavior is under:

```text
backend/authstatus_api/security/
```

Governance behavior is under:

```text
backend/authstatus_api/governance/
```

### Password authentication

The initial authentication path is:

```text
User submits username and password
  |
  v
Backend normalizes the username
  |
  v
Backend verifies the Argon2id password hash
  |
  +--> Invalid credentials update failed-login state
  |
  +--> Valid credentials continue to MFA or session creation
```

Repeated failed password attempts can temporarily lock the account.

### TOTP MFA

When MFA is enabled and no valid remembered-device token is accepted, password verification does not immediately create an authenticated session.

The flow becomes:

```text
Username and password accepted
  |
  v
Backend creates a short-lived MFA challenge
  |
  v
User submits current TOTP code
  |
  v
Backend verifies the challenge and code
  |
  v
Authenticated session is created
```

MFA secrets are encrypted before persistence.

Raw MFA challenge tokens are returned only to the client participating in the login flow. The backend stores a keyed digest rather than the raw challenge token.

### Remembered devices

After successful MFA verification, the user can optionally remember the device.

The trusted-device model is separate from the authenticated session:

```text
Password verification
  |
  v
Valid remembered-device token?
  |                    |
 yes                   no
  |                    |
  v                    v
Skip TOTP         Require MFA challenge
  |                    |
  +----------+---------+
             |
             v
      Create session
```

Remembered-device records have their own expiration and revocation state. The raw trusted-device token is kept in a protected browser cookie while the backend stores a keyed digest.

A remembered device does not bypass password verification and does not create a persistent authenticated session.

### Single active session

CareQFlow allows one active authenticated session per account.

When a new authenticated session is created, previous active sessions for that user are revoked.

This rule applies whether the login completed through password-only authentication, MFA verification, or a valid remembered-device path.

### Server-side session validation

The browser receives the raw session token through an HttpOnly cookie. The backend stores only a hash of that token.

For authenticated requests:

```text
Browser sends session cookie
  |
  v
Backend hashes and verifies the session token
  |
  v
Session, user, expiration, revocation, and account state are checked
  |
  v
Required password-change state is checked
  |
  v
Governance state is checked for protected application routes
  |
  v
Role requirements are enforced
```

For state-changing requests, the frontend reads the CSRF cookie and sends its value in the configured CSRF header. The backend verifies that the cookie and header values match.

### Inactivity timeout

Authenticated sessions use a configurable server-side inactivity timeout. The default is 20 minutes.

Authenticated application activity can extend the expiration of a session that is still valid. The update is designed not to revive an already expired session.

The backend communicates the current expiration time to the frontend. The frontend uses that value to:

- Display the required expiration warning
- Offer explicit session renewal
- Keep expiration state aligned across open CareQFlow tabs
- Clear protected state after logout or expiration

Session and CSRF tokens are rotated during explicit renewal.

Browser activity updates are throttled so ordinary interaction can extend the inactivity window without generating a request for every individual browser event.

The backend remains authoritative for session validity.

### Initial Admin setup

CareQFlow does not provide public registration.

Packaged Windows and Linux installations include local first-time Admin setup workflows. These workflows submit the initial Admin credentials only to the loopback CareQFlow API.

The bootstrap endpoint is available only while no users exist. After the first account is created, user management proceeds through authenticated Admin workflows or approved maintenance tooling.

### Governance prerequisite

After authentication and any required password change, CareQFlow evaluates the current organization governance attestation.

The application flow is:

```text
Authenticated user
  |
  v
Required password change?
  | yes
  v
Password-change workflow
  |
  no
  v
Current governance attestation accepted?
  |                         |
 yes                        no
  |                         |
  v                         v
Normal application    Governance setup state
                            |
                            +--> Admin may accept
                            |
                            +--> Non-Admin waits for Admin completion
```

Normal protected application routes are rejected until the current governance attestation has been accepted.

The governance status endpoint remains available during setup so the frontend can determine which state to display. The Admin acceptance route also remains available before governance is current.

Each accepted attestation records:

```text
Attestation version
Document revision
Organization name
Deployment mode
Accepting user
Acceptance time
CareQFlow application version
```

Attestation history is append-only and is also protected against direct update or deletion by database triggers. A future governance version or required document revision can require re-attestation without deleting prior records.

The governance attestation version, governance document revision, and CareQFlow application version are separate values.

The attestation version identifies the required governance acceptance generation. The document revision identifies the exact governance text revision that was accepted. The CareQFlow application version records which application release was running when the attestation was accepted.

A normal CareQFlow application-version change does not by itself require re-attestation. A change to the required governance attestation version or required governance document revision does require a new acceptance.

Older governance records created before document-revision tracking was introduced may have no stored document revision. Those records are preserved as historical records rather than having a revision reconstructed or invented.

### Roles

CareQFlow currently uses three roles:

- `Admin`
- `UR`
- `Read Only`

Backend dependencies enforce role requirements. Frontend role checks improve the interface but are not treated as the security boundary.

## Audit and Logging

Audit behavior is under:

```text
backend/authstatus_api/audit/
```

Audit records capture security, governance, authorization, document, backup, recovery, and administrative activity where supported by the workflow.

Current audit events are linked through a cryptographic hash chain. CareQFlow stores the current chain head separately and provides an Admin integrity-verification workflow. Older pre-chain events may remain as legacy records and are reported separately during verification.

Operational logging is under:

```text
backend/authstatus_api/observability/
```

Application logging is configured according to the environment. Production logging is designed to avoid including credentials, session tokens, encryption keys, and protected field values.

Audit records and operational logs serve different purposes:

- **Audit records** describe user or application actions that may need later review.
- **Operational logs** help diagnose service behavior and failures.

Neither should be treated as a complete organizational compliance record by itself.

## Registered Options

Registered facilities, insurers, and related portal details are handled under:

```text
backend/authstatus_api/registered_options/
```

This domain supports reusable values that appear across authorization workflows.

Keeping these values separate from authorization records allows the application to:

- Reuse facility and payer details
- Keep portal metadata consistent
- Reduce repetitive data entry
- Manage options through settings rather than free text alone

## PDF Intake

PDF intake is under:

```text
backend/authstatus_api/pdf_intake/
```

The flow is:

```text
User selects a PDF
  |
  v
Frontend uploads it for preview
  |
  v
Backend reads embedded text and form fields in memory
  |
  v
Eligible pages undergo local, isolated OCR
  |
  v
Template and extraction rules identify candidate values
  |
  v
Confidence and review flags are returned
  |
  v
User confirms or corrects values
  |
  v
Accepted values enter the authorization form
```

The PDF is not treated as authoritative. Extracted values are only suggestions until reviewed.

The intake pipeline is designed to:

- Process supported documents locally
- Avoid external OCR services
- Identify malformed or unsupported PDFs
- Mark uncertain fields for review
- Require explicit confirmation for flagged values

PDFium renders eligible pages in memory and Tesseract recognizes text using packaged English language data. OCR runs in a separate bounded worker and returns page-attributed text without replacing native evidence. Both Clinical Assessment and VOB previews preserve conflicts for manual review.

## Backup and Recovery

Backup logic is under:

```text
backend/authstatus_api/backups/
```

The backup flow is:

```text
Active database
  |
  v
Consistent database copy
  |
  v
Backup encryption
  |
  v
Encrypted backup file
  |
  v
Verification and retention handling
```

Backups are never restored directly over the active database as the first step.

The restore flow is:

```text
Encrypted backup
  |
  v
Decrypt into approved restore area
  |
  v
Validate restored database
  |
  v
Stage recovery candidate
  |
  v
Activate through controlled recovery workflow
```

This separation reduces the chance of replacing the active database with an invalid or incomplete restore.

CareQFlow also supports:

- Backup verification
- Retention periods
- A protected minimum backup count
- Windows scheduled backup tasks
- Linux systemd backup scheduling

## System and Recovery Operations

System-level operations are under:

```text
backend/authstatus_api/system/
```

This area coordinates operational actions that do not belong to the authorization domain, including recovery-related behavior exposed through the application.

Recovery paths are kept separate from the active database path. Production settings also restrict unsafe storage locations unless they are explicitly approved.

## Private Windows Deployment

Windows deployment files are under:

```text
deployment/windows/
```

Important files include:

```text
Caddyfile
CareQueue-AdminSetup.ps1
CareQueueApi.xml
CareQueueCaddy.xml
install-production.ps1
install-api-service.ps1
install-caddy-service.ps1
remove-api-service.ps1
remove-caddy-service.ps1
install-backup-task.ps1
remove-backup-task.ps1
run-api.ps1
installer/CareQueue.iss
installer/build-payload.ps1
installer/invoke-install.ps1
```

The packaged Windows installer is the normal private Windows installation path. The lower-level PowerShell scripts remain available for development, troubleshooting, and direct validation of install modes.

### Installed layout

The production installer uses:

```text
C:\Program Files\CareQueue
```

for installed application files, and:

```text
C:\ProgramData\CareQueue
```

for runtime data.

The runtime area contains locations for:

- Configuration
- Active data
- Backups
- Restore staging
- Recovery staging
- Upgrade recovery records
- Preserved application recovery assets
- API logs
- Caddy data and logs

The installer generates independent production keys during the first installation and preserves the existing environment file during upgrades, repairs, and uninstall/reinstall flows that retain ProgramData.

### Windows services

The production deployment uses two Windows services:

```text
CareQueueApi
CareQueueCaddy
```

`CareQueueApi` runs FastAPI through Uvicorn on:

```text
127.0.0.1:8000
```

`CareQueueCaddy`:

- Serves the built frontend
- Terminates HTTPS
- Proxies `/api` requests to the API service
- Depends on the API service
- Stores its local certificate authority data under ProgramData

WinSW is used as the Windows service wrapper.

### Installer operation modes

When CareQFlow is not installed, the packaged installer presents the normal install flow. When an existing installation is detected, it offers Upgrade, Repair, and Uninstall.

Rollback is offered only when the installer finds an eligible failed-upgrade recovery record with the required preserved recovery assets.

The supported Windows modes are:

- Install
- Upgrade
- Repair
- Rollback
- Uninstall

Install, Upgrade, and Repair validate service state and local application health after installation work completes.

Upgrade also preserves a verified pre-upgrade encrypted database backup, archives and checksums the previously installed application, and writes a durable recovery record before application replacement.

When a supported Upgrade fails after the recovery state has been created, Rollback can restore the previous application and pre-upgrade database together, restart the CareQFlow services, validate application health, restore the previous installed-version metadata, and record durable rollback completion.

Uninstall removes Windows services and installed application files while preserving runtime data under ProgramData.

### Private HTTPS and Secure LAN

Packaged Windows and Linux deployment support three network modes: `LocalOnly`, `SecureLan` and `Tailscale`. Tailscale mode uses an existing connected tailnet and the verified host Tailscale IPv4 HTTPS origin. Tailnet policy and client certificate trust remain operator responsibilities.

Local-only installations use:

```text
https://careqflow.local
```

with the hostname mapped to loopback on the CareQFlow host.

Secure LAN installations retain `https://careqflow.local` while also exposing Caddy on an administrator-selected RFC1918 IPv4 HTTPS origin for approved clients on the same trusted private network. FastAPI remains bound to `127.0.0.1:8000`, and the SQLCipher database remains host-local.

On Windows, the Secure LAN firewall rule permits inbound TCP 443 only on the Windows Private profile from `LocalSubnet`. On Linux, CareQFlow requires an active UFW or firewalld firewall and installs a managed TCP 443 allow rule scoped to the selected local subnet. Neither platform opens the backend API port directly to the network.

Secure LAN client onboarding exports the public Caddy root certificate and certificate fingerprint information. Windows and Linux include platform-specific trust-installation scripts that can also map `careqflow.local` to the administrator-selected server address, so enrolled clients can use the friendly hostname without maintaining a second CareQFlow backend or database.

The Caddy root certificate must be trusted only on approved client systems or managed through an appropriate organizational certificate process. A stable private server address, such as one maintained with a DHCP reservation or appropriately managed static configuration, is recommended.

This setup is private to the configured machine or trusted private network. It is not a public internet deployment.

## Linux Deployment

Linux deployment files are under:

```text
deployment/linux/
```

The packaged Linux deployment includes:

```text
Caddyfile
CareQFlow-AdminSetup.sh
install-production.sh
uninstall-production.sh
installer/build-payload.ps1
installer/invoke-install.sh
networking/Export-CareQFlowClientTrust.sh
networking/Install-CareQFlowClientTrust.sh
networking/Set-CareQFlowNetworkAccess.sh
systemd/carequeue-api.service
systemd/carequeue-backup.service
systemd/carequeue-backup.timer
systemd/carequeue-caddy.service
```

The Linux release is distributed as a versioned tar archive:

```text
CareQFlow-Linux-Setup-<version>.tar.gz
```

The installer supports:

- Install
- Upgrade
- Repair
- Rollback
- Uninstall

The production layout separates application files from configuration, data, logs, and recovery assets.

The CareQFlow installer creates a dedicated `carequeue` service identity, installs the backend runtime and prebuilt frontend, preserves existing production configuration during Upgrade or Repair, installs systemd units, configures Caddy, applies the selected Local Only, Secure LAN or Tailscale network mode, enables encrypted backup scheduling, establishes private HTTPS trust, starts the services, and performs post-install health checks.

Upgrade preserves a verified pre-upgrade encrypted database backup, a checksummed archive of the previous application, version metadata, and a durable recovery record before application replacement.

After an eligible failed Upgrade, Rollback restores the preserved previous application and systemd service definitions, stages and activates the pre-upgrade database through the installed recovery tooling, restores required services and the backup timer, validates health and readiness, restores the previous installed-version metadata, and records durable rollback completion.

The packaged services keep FastAPI bound to:

```text
127.0.0.1:8000
```

and place Caddy in front of the application.

The default packaged private origin is:

```text
https://careqflow.local
```

Secure LAN adds an administrator-selected RFC1918 IPv4 HTTPS origin, keeps FastAPI loopback-only, manages a subnet-scoped TCP 443 UFW or firewalld rule, and generates a Linux client trust package with independent SHA-256 fingerprint verification. A stable private server address is recommended for long-lived deployments.

The Linux deployment is intended for administrators comfortable with Linux, systemd, package installation, certificate trust, and operating-system permissions.

## Android Client

Android client files are under:

```text
deployment/android/
```

The Android application is a native Kotlin/WebView client. It does not run FastAPI, SQLCipher, Caddy, or a second CareQFlow database on the device. Instead, it connects over HTTPS to an existing CareQFlow host and renders the frontend served by that host.

The client enforces HTTPS, rejects TLS certificate errors, restricts in-app navigation to the configured CareQFlow origin, and allows an administrator or user to configure the approved CareQFlow server URL. The default Android network security policy trusts system CAs only. When a CareQFlow host uses Caddy's internal certificate authority, an administrator must build a deployment-specific APK containing the verified public root CA and exact approved hostnames or IPv4 addresses. The private CA is scoped to those hosts and is not installed into the device-wide user trust store by the app.

This design keeps the host database, audit trail, backup workflow, authentication boundary, and backend logic centralized while allowing Android devices to participate as clients.

## Testing Structure

Backend tests are under:

```text
backend/tests/
```

They are organized by domain, including authorization, security, governance, audit, backup, PDF intake, configuration, database encryption, observability, deployment, and system behavior.

Frontend tests are colocated under `__tests__` directories and use Vitest and Testing Library.

The primary checks are:

```powershell
pytest backend\tests -n auto -q
ruff check . --fix
```

and:

```powershell
npm test
npm run build
```

Security-focused development checks also include Bandit, dependency auditing, npm audit, and code scanning.

## Design Principles

CareQFlow follows several practical design rules.

### Local-first operation

The application is designed to operate without sending authorization data to a hosted CareQFlow service.

### Explicit security boundaries

Password authentication, MFA, remembered-device handling, sessions, authorization, governance enforcement, CSRF handling, encryption, backup encryption, and audit behavior are separate concerns rather than one shared mechanism.

### Domain ownership

Authorization, security, governance, backup, audit, registered-option, PDF intake, and system behavior are grouped into their own backend packages.

### Backend-enforced access

The frontend may hide controls based on role, but the backend decides whether an action is allowed.

### Review before acceptance

PDF extraction and recovery operations require review or staging rather than silently changing active data.

### Separate development and production behavior

Development may use separate frontend and backend origins. Production uses same-origin HTTPS and stricter configuration validation.

### Controlled installation lifecycle

Packaged Windows and Linux Install, Upgrade, Repair, Rollback, and Uninstall flows keep service orchestration inside the deployment layer.

Upgrade preserves verified pre-upgrade recovery assets before application replacement. Rollback uses those assets to recover the previous application and database together rather than treating application-file replacement as a complete downgrade strategy.

Runtime data and keys are preserved where appropriate, and supported state-changing operations perform platform-specific validation before being treated as complete.

## Current Limitations

The current architecture has several known boundaries:

- The built-in private HTTPS configurations are not public internet deployment templates.
- PDF intake supports bounded local English OCR and deterministic response extraction for supported forms and mark layouts; unsupported layouts, ambiguous marks, handwriting and unreliable scans still require manual review.
- Technical controls and governance attestation do not establish HIPAA compliance by themselves.
- Operational monitoring, endpoint protection, periodic access review, incident response, secure key custody, and organizational policy remain deployment responsibilities.
- Linux deployment currently targets supported Debian-based systems and should be validated on the exact target operating-system version.
- Interrupted-upgrade and interrupted-rollback behavior still require broader cross-release and operating-system validation.
- Rollback depends on intact failed-upgrade recovery records, verified pre-upgrade backups, preserved application archives, and the encryption keys required to read protected data.
- Public DNS and publicly trusted certificate deployment require separate design and security review.
- A public demonstration environment must use synthetic data and independent credentials, keys, storage, and backups.

See [SECURITY.md](SECURITY.md) for security assumptions and reporting, and [ROADMAP.md](ROADMAP.md) for planned work.
