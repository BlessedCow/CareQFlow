# CareQFlow Android client

This Android module is a native WebView client for a CareQFlow host.

The Android device does not run the CareQFlow Python backend or SQLCipher database.
It connects over HTTPS to the CareQFlow host, which remains the single source of
truth for application data, authentication, audit logging, backups, and database
encryption.

## Default server

The default server URL is:

`https://careqflow.local/`

The server can be changed from the app's **Server settings** menu.

Only HTTPS server URLs are accepted. Cleartext HTTP is disabled by Android's
network security configuration.

## Device requirements and privacy

Android 13 (API 33) or later is required. A supported Android version alone does
not guarantee that a device is patched: use a device with current Android
security updates and an up-to-date Android System WebView. The app targets
Android 17 (API 37).

For compatibility testing on Android 11 (API 30) or later, opt in explicitly:

```powershell
.\deployment\android\gradlew.bat -p .\deployment\android :app:assembleDebug -PcareqflowAndroid11Testing=true
```

The opt-in applies to both debug and release builds, including private CA builds,
changes the minimum SDK to 30, and labels the version `0.7.5-android11-test`.
These builds are for synthetic-data testing only, not production deployment.
Without the property, the minimum SDK remains 33. Build outputs share the same
paths and application ID; rebuild without the property before production signing.
Android 11 retains secure-window and obscured-touch protections but does not
provide the Android 12 system-level overlay hiding API.

Android 17 requires local-network permission for direct private-network
connections. If a connection fails and this permission has not been granted,
choose **Allow local network access** on the connection error screen. If denied,
allow the permission in Android app settings and retry. The app does not perform
network discovery or automatically request the permission on public HTTPS connections.

Changing the server origin discards the old WebView and its history, requests
cache and JavaScript storage deletion, and waits for cookie removal before
reconnecting. An interrupted cookie reset is retried on the next launch. The
first launch after an upgrade from a client without the current trust-policy
marker also clears local browser data. A change to the packaged CA or its
approved host list requires fresh local browser state. Log in again after
switching servers or changing the trust policy. Local cleanup does not revoke
sessions or remembered devices on the host;
use the server's logout and security controls for that purpose.

Screenshots, screen recording and non-secure display output are restricted by
Android's secure-window flag. Application data is excluded from standard Android
backup and device-transfer mechanisms. These restrictions do not protect against a
compromised device or all device-specific extraction methods. Both native
activities reject touches flagged as obscured by the platform and restrict
non-system overlays while the app is visible on Android 12 or later. The WebView denies camera and
microphone permission requests, cancels HTTP authentication and TLS
client-certificate requests, and rejects Safe Browsing hits without allowing
the user to proceed.

## PDF selection

The Android client supports single PDF selection for the host's intake,
clinical assessment and authorization document forms. Selection uses Android's
Storage Access Framework with temporary read access only. The app rejects
unsupported file-selection modes, non-document URIs, missing read grants and
non-PDF provider types. File and content URL navigation remain disabled. The
selection is canceled when its WebView navigates, changes servers or is destroyed.
The client does not take persistent document permissions. The host remains
responsible for validating uploaded bytes, file size and authorization.

Test with synthetic PDFs on a supported device. PDF downloads and external PDF
viewer integration are not provided by this client.

## Private CA support

The standard APK trusts Android system certificate authorities only. It does
not trust certificates merely because they were installed by a device user.
Publicly trusted HTTPS deployments can use the standard APK. The default
`careqflow.local` address generally uses a private CA and therefore requires a
customized APK unless its certificate is otherwise trusted by the system.

For Caddy internal-CA deployments on Windows or Linux, generate an Android
resource overlay from the deployment's **public root CA certificate**. Do not
export a CA signing key, server key, PKCS#12 key bundle or other secret. The
private root is trusted only for the explicitly approved hostnames or IPv4
addresses in the overlay; those hosts do not additionally trust the system CA
store. Other hosts retain normal system trust. Wildcards, URL paths, ports,
ambiguous numeric hosts and IPv6 literals are not supported by the private-CA
resource generator. The server certificate must still match the configured
hostname or IP address, be valid and chain to the approved root. TLS errors are
never bypassed.

### Build for a private CA deployment

1. Obtain the public root certificate through an approved administrative
   channel from the host. See the [Windows](../../docs/deployment/windows.md)
   and [Linux](../../docs/deployment/linux.md) deployment documentation for CA
   distribution. For Linux, use the public certificate from the generated
   client trust package. On the Windows host, the public root is located at
   `C:\ProgramData\CareQueue\Caddy\Data\caddy\pki\authorities\local\root.crt`
   for the default installation.
2. Verify its certificate SHA-256 fingerprint independently on the trusted
   host. For example, `keytool -printcert -file root.crt` (the SHA256 certificate
   fingerprint) or `openssl x509 -in root.crt -noout -fingerprint -sha256`.
   Do not use the file hash of a PEM file as the certificate fingerprint or
   obtain the expected fingerprint from an untrusted network response.
3. On the build workstation, use Python 3.11+ with the `cryptography` dependency
   from the backend development environment. Generate a new external resource
   directory; do not edit or commit the generated files. The following example
   uses a synthetic LAN address and prompts for the verified fingerprint.

```powershell
$CaPath = 'C:\CareQFlow-Security\root.crt'
$TrustResources = 'C:\CareQFlow-Security\android-trust'
$Fingerprint = Read-Host 'Approved CA certificate SHA-256 fingerprint'
python .\deployment\android\tools\prepare_private_ca.py --ca $CaPath --sha256 $Fingerprint --host careqflow.local --host 192.168.1.20 --output $TrustResources
if ($LASTEXITCODE -ne 0) { throw 'Private CA resource generation failed.' }
.\deployment\android\gradlew.bat -p .\deployment\android :app:assembleRelease "-PcareqflowTrustResources=$TrustResources"
if ($LASTEXITCODE -ne 0) { throw 'Android release build failed.' }
```

The output directory must not already exist, its parent must exist, and it must
be outside the repository. Replace the example host address with the actual
approved server address. Repeat `--host` for additional exact names or IPv4
addresses served by the same CA. The resource overlay must be supplied for every
private deployment build; ordinary builds without the Gradle property use the
system-only policy. The app does not need the root installed into Android's
user CA store. Use the server's approved hostname or exact LAN IP in the app.
Ensure that name resolution and network access are configured on the device.

For a root CA change, create a new resource directory, verify the new fingerprint,
rebuild and sign an updated APK with the same authorized app signing key and a
higher version code for distribution. The app clears local browser state when
its packaged trust policy changes. If compromise is suspected, also revoke
server-side sessions and remembered devices; the APK update cannot invalidate
credentials already captured by an attacker.

Deployment-specific APKs require a trusted build and signing process. Never
share the publisher's signing key with site administrators. Administrators who
sign their own deployments must manage their own signing key and update channel;
Android will not accept in-place updates signed with an unrelated key.

## Build

From the repository root:

```powershell
.\deployment\android\gradlew.bat -p .\deployment\android testDebugUnitTest
.\deployment\android\gradlew.bat -p .\deployment\android assembleDebug
```

Run device-level regression tests on a disposable emulator or dedicated test
device; these tests clear the application's WebView cookies.

```powershell
.\deployment\android\gradlew.bat -p .\deployment\android :app:connectedDebugAndroidTest
```

The debug APK is generated at:

`deployment\android\app\build\outputs\apk\debug\app-debug.apk`

The release APK is generated at:

`deployment\android\app\build\outputs\apk\release\app-release-unsigned.apk`

### Release signing

Release assembly intentionally does not store signing secrets in Gradle. Never
ship the debug APK or an unsigned release APK. Keep the production signing key
and signed output outside the repository. Maintain protected offline backups
of the signing key and its credentials. The signing key is distinct from the
CareQFlow server CA signing key.

Create a dedicated signing key once using the JDK `keytool` command or Android
Studio's signing wizard. This example assumes the external directory already
exists and that `keytool` from the JDK is available on PATH. The command prompts
for the keystore password; do not use password command-line arguments.

```powershell
$Keystore = 'C:\CareQFlow-Security\careqflow-release.p12'
keytool -genkeypair -keystore $Keystore -storetype PKCS12 -alias careqflow-release -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=CareQFlow Release'
keytool -list -v -keystore $Keystore -alias careqflow-release
```

Record the release signing certificate's SHA-256 fingerprint in an approved
release record. For every release, verify the signer using that known value.
Select an installed Android SDK Build Tools directory with `aapt2`, `zipalign`
and `apksigner`. The signing script checks the package name, rejects debuggable
APKs, aligns the archive, signs using APK signature schemes v2/v3, verifies the
signature and expected certificate fingerprint, and emits a SHA-256 file hash.
It refuses to overwrite an existing signed APK.

```powershell
$BuildTools = Read-Host 'Full path to the installed Android SDK build-tools version directory'
$SignerFingerprint = Read-Host 'Approved release signing certificate SHA-256 fingerprint'
$InputApk = '.\deployment\android\app\build\outputs\apk\release\app-release-unsigned.apk'
$OutputApk = 'C:\CareQFlow-Security\CareQFlow-0.7.5-release.apk'
.\deployment\android\tools\sign-release.ps1 -BuildToolsDirectory $BuildTools -Keystore $Keystore -KeyAlias careqflow-release -ExpectedSignerSha256 $SignerFingerprint -InputApk $InputApk -OutputApk $OutputApk
```

Scan the signed release APK rather than the unsigned intermediate. A signed
release requires the same signing key for subsequent compatible updates.
The signing helper cannot establish whether a particular source checkout or
private deployment overlay was approved; retain build provenance and verify
those inputs before signing.

## Kotlin source analysis

Detekt and ktlint run as isolated Gradle CLI tasks using pinned versions in the
version catalog. Their dependencies are not included in the Android APK. Detekt
uses its default source-only rules without Android type resolution. A narrowly
scoped method-count exception keeps activity and WebView lifecycle management
together; no global Detekt rules are disabled.

From the repository root, run both checks:

```powershell
.\deployment\android\gradlew.bat -p .\deployment\android :detekt :ktlintCheck --continue
```

To apply automatic formatting, run the following separately, review the changes,
and rerun the checks and Android tests:

```powershell
.\deployment\android\gradlew.bat -p .\deployment\android :ktlintFormat
```

## APK static security analysis

Build and sign the release APK and scan it with a locally hosted
[MobSF](https://github.com/MobSF/Mobile-Security-Framework-MobSF) instance.
Use an isolated development environment and do not upload production data,
credentials or signing keys. Keep scan reports outside the repository. APK
static analysis does not replace device-level TLS, WebView or session tests.
Review heuristic findings against the exact APK and originating source or
dependency; a score or absence of a finding does not establish security.

Validate both the system-only and private-CA builds. In a synthetic test
installation, confirm that an approved private CA and matching hostname work,
an unrelated user-installed CA is rejected, an incorrect or expired server
certificate is rejected, and no HTTP connection succeeds. Verify the private
CA does not apply to other hostnames. Test local-network permission denial and
recovery on Android 17. Verify signing and update compatibility before
publishing. Use only synthetic patient data during testing.

Run the certificate generator regression tests separately from the Android
build tasks:

```powershell
python -m unittest discover -s deployment/android/tools/tests -v
```

## Scope

This Android client deliberately does not contain:

- Python or FastAPI
- SQLCipher database files
- CareQFlow backend services
- Caddy
- Termux or a Linux userspace
- an embedded production copy of the React frontend

The CareQFlow host serves the current frontend and API so Android clients stay in
sync with the deployed server version.
