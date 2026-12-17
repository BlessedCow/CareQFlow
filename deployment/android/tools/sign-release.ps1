<#
.SYNOPSIS
    Signs a CareQFlow release APK and verifies the resulting signature.
.DESCRIPTION
    The signing key and output APK must be outside the source repository.
    apksigner prompts interactively for the keystore and key passwords.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$BuildToolsDirectory,

    [Parameter(Mandatory = $true)]
    [string]$Keystore,

    [Parameter(Mandatory = $true)]
    [string]$KeyAlias,

    [Parameter(Mandatory = $true)]
    [string]$ExpectedSignerSha256,

    [Parameter(Mandatory = $true)]
    [string]$InputApk,

    [Parameter(Mandatory = $true)]
    [string]$OutputApk
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$RepositoryPrefix = $Repository.TrimEnd([char[]]@('\', '/')) + [IO.Path]::DirectorySeparatorChar
$Keystore = (Resolve-Path -LiteralPath $Keystore).Path
$InputApk = (Resolve-Path -LiteralPath $InputApk).Path
$OutputApk = [IO.Path]::GetFullPath($OutputApk)
$BuildToolsDirectory = (Resolve-Path -LiteralPath $BuildToolsDirectory).Path
$ExpectedSignerSha256 = ($ExpectedSignerSha256 -replace ':', '').ToLowerInvariant()

if ($ExpectedSignerSha256 -notmatch '^[0-9a-f]{64}$') {
    throw 'Provide the SHA-256 fingerprint of the approved release signing certificate.'
}

foreach ($Path in @($Keystore, $OutputApk)) {
    if ($Path.StartsWith($RepositoryPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Signing keys and signed APKs must remain outside the source repository.'
    }
}

if ([IO.Path]::GetExtension($InputApk) -ne '.apk' -or
    [IO.Path]::GetExtension($OutputApk) -ne '.apk') {
    throw 'Input and output must be APK files.'
}
if (Test-Path -LiteralPath $OutputApk) {
    throw 'The output APK already exists. Choose a new output filename.'
}
$OutputDirectory = Split-Path -Parent $OutputApk
if (-not (Test-Path -LiteralPath $OutputDirectory -PathType Container)) {
    throw 'The output directory does not exist.'
}
if (-not (Test-Path -LiteralPath $Keystore -PathType Leaf)) {
    throw 'Release keystore does not exist.'
}

$Aapt2 = Join-Path $BuildToolsDirectory 'aapt2.exe'
$ZipAlign = Join-Path $BuildToolsDirectory 'zipalign.exe'
$ApkSigner = Join-Path $BuildToolsDirectory 'apksigner.bat'
foreach ($Tool in @($Aapt2, $ZipAlign, $ApkSigner)) {
    if (-not (Test-Path -LiteralPath $Tool -PathType Leaf)) {
        throw "Android SDK Build Tools executable is missing: $Tool"
    }
}

# Reject incorrect packages and debuggable application builds before using a release key.
$Badging = @(& $Aapt2 dump badging $InputApk)
if ($LASTEXITCODE -ne 0) {
    throw 'APK package metadata could not be read.'
}
if (-not ($Badging -match "^package: name='com\.blessedcow\.careqflow' ")) {
    throw 'The APK is not the CareQFlow Android application.'
}
if ($Badging -match '^application-debuggable\b') {
    throw 'Refusing to sign a debuggable APK with a release key.'
}

$TemporaryDirectory = Join-Path $OutputDirectory ('.careqflow-sign-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TemporaryDirectory -ErrorAction Stop | Out-Null
$AlignedApk = Join-Path $TemporaryDirectory 'aligned.apk'
$SignedApk = Join-Path $TemporaryDirectory 'signed.apk'

try {
    # Align before signing. Passwords are never passed on the command line.
    & $ZipAlign -P 16 -f 4 $InputApk $AlignedApk
    if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed.' }

    & $ApkSigner sign --ks $Keystore --ks-key-alias $KeyAlias `
        --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true `
        --v4-signing-enabled false --out $SignedApk $AlignedApk
    if ($LASTEXITCODE -ne 0) { throw 'APK signing failed.' }

    $Verification = @(& $ApkSigner verify --verbose --print-certs $SignedApk)
    if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
    $Verification | ForEach-Object { Write-Host $_ }

    $Fingerprints = @(
        foreach ($Line in $Verification) {
            if ($Line -match '^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]{64})\s*$') {
                $Matches[1].ToLowerInvariant()
            }
        }
    )
    if ($Fingerprints.Count -ne 1 -or $Fingerprints[0] -ne $ExpectedSignerSha256) {
        throw 'APK signing certificate does not match the approved release signing certificate.'
    }
    if ($Verification -match '^Signer #\d+ certificate DN:.*CN=Android Debug\b') {
        throw 'A debug signing certificate cannot be used for release distribution.'
    }

    & $ZipAlign -c -P 16 4 $SignedApk
    if ($LASTEXITCODE -ne 0) { throw 'Signed APK alignment verification failed.' }

    # File.Move refuses to overwrite a destination that appeared during signing.
    [IO.File]::Move($SignedApk, $OutputApk)
    Get-FileHash -LiteralPath $OutputApk -Algorithm SHA256
}
finally {
    Remove-Item -LiteralPath $TemporaryDirectory -Recurse -Force
}
