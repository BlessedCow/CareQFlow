[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern("^https://")]
    [string]$ApplicationOrigin,

    [string]$SourceDirectory,

    [string]$InstallDirectory = "C:\Program Files\CareQueue",

    [string]$DataDirectory = "C:\ProgramData\CareQueue",

    [Parameter(Mandatory)]
    [ValidatePattern("^\d+\.\d+\.\d+$")]
    [string]$ReleaseVersion,

    [string]$PythonExecutable = "python",

    [string]$FrontendBuildDirectory,

    [string]$BackendWheelDirectory,

    [string]$PrivatePythonRuntimeDirectory,

    [string]$VendorAssetDirectory,

    [ValidateSet(
        "LocalOnly",
        "SecureLan",
        "Tailscale"
    )]

    [string]$NetworkMode = "LocalOnly",

    [switch]$Force,

    [switch]$SkipPermissionHardening,

    [switch]$DeferServiceActivation
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "ServiceSecurity.ps1")
if ($SkipPermissionHardening) { throw "Production permission hardening cannot be skipped." }
Assert-CareQFlowDeploymentRoots -InstallDirectory $InstallDirectory -DataDirectory $DataDirectory

if (-not $SourceDirectory) {
    $SourceDirectory = (
        Resolve-Path `
            -LiteralPath (
            Join-Path `
                $PSScriptRoot `
                "..\.."
        )
    ).Path
}

function Test-Administrator {
    $currentIdentity = (
        [Security.Principal.WindowsIdentity]::GetCurrent()
    )

    $currentPrincipal = (
        [Security.Principal.WindowsPrincipal]::new(
            $currentIdentity
        )
    )

    return $currentPrincipal.IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )
}

function Protect-CareQFlowRuntimeDirectory {
    param([Parameter(Mandatory)][string]$Path)

    $fullPath = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($fullPath -eq [IO.Path]::GetPathRoot($fullPath).TrimEnd('\')) {
        throw "The CareQFlow runtime directory cannot be a drive root."
    }

    $root = Get-Item -LiteralPath $fullPath -Force -ErrorAction Stop
    if (-not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "The CareQFlow runtime directory must be a regular directory."
    }

    $administrators = [Security.Principal.SecurityIdentifier]::new("S-1-5-32-544")
    $system = [Security.Principal.SecurityIdentifier]::new("S-1-5-18")
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($administrators)
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($identity in @($administrators, $system)) {
        $rule = [Security.AccessControl.FileSystemAccessRule]::new(
            $identity,
            [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.InheritanceFlags]"ContainerInherit, ObjectInherit",
            [Security.AccessControl.PropagationFlags]::None,
            [Security.AccessControl.AccessControlType]::Allow
        )
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $fullPath -AclObject $acl -ErrorAction Stop

    # Inspect each directory without traversing reparse points before changing descendants.
    $pending = [Collections.Generic.Stack[string]]::new()
    $pending.Push($fullPath)
    while ($pending.Count -gt 0) {
        foreach ($item in (Get-ChildItem -LiteralPath ($pending.Pop()) -Force -ErrorAction Stop)) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "The CareQFlow runtime directory contains an unsupported reparse point."
            }
            if ($item.PSIsContainer) {
                $pending.Push($item.FullName)
            }
        }
    }

    if (@(Get-ChildItem -LiteralPath $fullPath -Force).Count -gt 0) {
        $children = Join-Path $fullPath "*"
        & icacls.exe $children /setowner "*S-1-5-32-544" /T /L | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "Unable to restrict ownership of CareQFlow runtime files."
        }
        & icacls.exe $children /reset /T /L | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "Unable to propagate restricted CareQFlow runtime permissions."
        }
    }
}

function New-FernetKey {
    $keyBytes = New-Object byte[] 32
    $randomGenerator = (
        [Security.Cryptography.RandomNumberGenerator]::Create()
    )

    try {
        $randomGenerator.GetBytes($keyBytes)
    }
    finally {
        $randomGenerator.Dispose()
    }

    $encodedKey = [Convert]::ToBase64String($keyBytes)
    $encodedKey = $encodedKey.Replace("+", "-")
    $encodedKey = $encodedKey.Replace("/", "_")

    return $encodedKey
}

function New-RandomSecret {
    param(
        [ValidateRange(32, 256)]
        [int]$ByteCount = 48
    )

    $secretBytes = New-Object byte[] $ByteCount
    $randomGenerator = (
        [Security.Cryptography.RandomNumberGenerator]::Create()
    )

    try {
        $randomGenerator.GetBytes($secretBytes)
    }
    finally {
        $randomGenerator.Dispose()
    }

    $encodedSecret = [Convert]::ToBase64String(
        $secretBytes
    )

    $encodedSecret = $encodedSecret.Replace("+", "-")
    $encodedSecret = $encodedSecret.Replace("/", "_")
    $encodedSecret = $encodedSecret.TrimEnd("=")

    return $encodedSecret
}

function Invoke-ExternalCommand {
    param(
        [Parameter(Mandatory)]
        [string]$Executable,

        [Parameter(Mandatory)]
        [string[]]$Arguments,

        [Parameter(Mandatory)]
        [string]$FailureMessage
    )

    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        & $Executable @Arguments 2>&1 | ForEach-Object { $_.ToString() }
        $commandExitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }

    if ($commandExitCode -ne 0) {
        throw "$FailureMessage Exit code: $commandExitCode"
    }
}
function Stop-CareQueueService {
    param(
        [Parameter(Mandatory)]
        [string]$Name,

        [Parameter(Mandatory)]
        [string]$DisplayName
    )

    $service = Get-Service `
        -Name $Name `
        -ErrorAction SilentlyContinue

    if (-not $service) {
        return $false
    }

    if ($service.Status -eq "Stopped") {
        return $false
    }

    Write-Host "Stopping $DisplayName..."

    Stop-Service `
        -Name $Name `
        -ErrorAction Stop

    $service.WaitForStatus(
        [System.ServiceProcess.ServiceControllerStatus]::Stopped,
        [TimeSpan]::FromSeconds(30)
    )

    $service.Refresh()

    if ($service.Status -ne "Stopped") {
        throw "$DisplayName did not stop within the expected time."
    }

    return $true
}

function Start-CareQueueService {
    param(
        [Parameter(Mandatory)]
        [string]$Name,

        [Parameter(Mandatory)]
        [string]$DisplayName
    )

    $service = Get-Service `
        -Name $Name `
        -ErrorAction SilentlyContinue

    if (-not $service) {
        throw "$DisplayName is no longer installed."
    }

    if ($service.Status -eq "Running") {
        return
    }

    Write-Host "Starting $DisplayName..."

    Start-Service `
        -Name $Name `
        -ErrorAction Stop

    $service.WaitForStatus(
        [System.ServiceProcess.ServiceControllerStatus]::Running,
        [TimeSpan]::FromSeconds(30)
    )

    $service.Refresh()

    if ($service.Status -ne "Running") {
        throw "$DisplayName did not start within the expected time."
    }
}

if (-not (Test-Administrator)) {
    throw "This script must be run from PowerShell as Administrator."
}

Assert-CareQFlowHostSecurity

try {
    $applicationUri = [Uri]$ApplicationOrigin
}
catch {
    throw "ApplicationOrigin must be a valid absolute HTTPS origin."
}

if (
    -not $applicationUri.IsAbsoluteUri `
        -or $applicationUri.Scheme -ne "https" `
        -or -not $applicationUri.Host `
        -or $applicationUri.UserInfo `
        -or $applicationUri.AbsolutePath -ne "/" `
        -or $applicationUri.Query `
        -or $applicationUri.Fragment
) {
    throw (
        "ApplicationOrigin must contain only an HTTPS scheme, hostname, " +
        "and optional port. Paths, credentials, queries, and fragments " +
        "are not allowed."
    )
}

$normalizedApplicationOrigin = (
    $applicationUri.GetLeftPart(
        [System.UriPartial]::Authority
    )
).TrimEnd("/")

$localApplicationOrigin = "https://careqflow.local"

$applicationOrigins = @(
    @(
        $localApplicationOrigin
        $normalizedApplicationOrigin
    ) | Select-Object -Unique
)

$resolvedSourceDirectory = (
    Resolve-Path -LiteralPath $SourceDirectory
).Path

$requiredSourcePaths = @(
    "LICENSE",
    "LICENSES\BUSL-1.1.txt",
    "LICENSES\MIT.txt",
    "backend\authstatus_api",
    "backend\scripts",
    "backend\requirements.txt",
    "backend\authstatus_api\pdf_intake\tessdata\eng.traineddata",
    "backend\authstatus_api\pdf_intake\tessdata\LICENSE.txt",
    "backend\authstatus_api\pdf_intake\tessdata\NOTICE.txt",
    "deployment\windows\run-api.ps1",
    "deployment\windows\ServiceSecurity.ps1",
    "deployment\windows\CareQueueApi.xml",
    "deployment\windows\Caddyfile",
    "deployment\windows\install-api-service.ps1",
    "deployment\windows\remove-api-service.ps1",
    "deployment\windows\networking\Set-CareQFlowNetworkAccess.ps1"
    "deployment\windows\networking\Export-CareQFlowClientTrust.ps1"
)

foreach ($relativePath in $requiredSourcePaths) {
    $requiredPath = Join-Path `
        $resolvedSourceDirectory `
        $relativePath

    if (-not (Test-Path -LiteralPath $requiredPath)) {
        throw "Required production source was not found: $requiredPath"
    }
}

$pythonCommand = $null

if (-not $PrivatePythonRuntimeDirectory) {
    $pythonCommand = Get-Command `
        $PythonExecutable `
        -ErrorAction SilentlyContinue

    if (-not $pythonCommand) {
        throw "Python executable was not found: $PythonExecutable"
    }
}

$resolvedFrontendBuildDirectory = $null

if ($FrontendBuildDirectory) {
    $resolvedFrontendBuildDirectory = (
        Resolve-Path `
            -LiteralPath $FrontendBuildDirectory `
            -ErrorAction Stop
    ).Path

    if (
        -not (
            Test-Path `
                -LiteralPath $resolvedFrontendBuildDirectory `
                -PathType Container
        )
    ) {
        throw (
            "The prebuilt frontend directory was not found: " +
            $resolvedFrontendBuildDirectory
        )
    }

    $prebuiltIndexPath = Join-Path `
        $resolvedFrontendBuildDirectory `
        "index.html"

    if (
        -not (
            Test-Path `
                -LiteralPath $prebuiltIndexPath `
                -PathType Leaf
        )
    ) {
        throw (
            "The prebuilt frontend directory does not contain " +
            "index.html: $resolvedFrontendBuildDirectory"
        )
    }
}
else {
    $npmCommand = Get-Command `
        "npm" `
        -ErrorAction SilentlyContinue

    if (-not $npmCommand) {
        throw (
            "npm was not found on PATH. Provide " +
            "-FrontendBuildDirectory to install a prebuilt frontend."
        )
    }
}
$resolvedBackendWheelDirectory = $null

if ($BackendWheelDirectory) {
    $resolvedBackendWheelDirectory = (
        Resolve-Path `
            -LiteralPath $BackendWheelDirectory `
            -ErrorAction Stop
    ).Path

    if (
        -not (
            Test-Path `
                -LiteralPath $resolvedBackendWheelDirectory `
                -PathType Container
        )
    ) {
        throw (
            "The backend wheel directory was not found: " +
            $resolvedBackendWheelDirectory
        )
    }

    $backendWheels = @(
        Get-ChildItem `
            -LiteralPath $resolvedBackendWheelDirectory `
            -Filter "*.whl" `
            -File `
            -ErrorAction Stop
    )

    if ($backendWheels.Count -eq 0) {
        throw (
            "The backend wheel directory does not contain any " +
            "Python wheel files: $resolvedBackendWheelDirectory"
        )
    }
}
$resolvedPrivatePythonRuntimeDirectory = $null

if ($PrivatePythonRuntimeDirectory) {
    $resolvedPrivatePythonRuntimeDirectory = (
        Resolve-Path `
            -LiteralPath $PrivatePythonRuntimeDirectory `
            -ErrorAction Stop
    ).Path

    if (
        -not (
            Test-Path `
                -LiteralPath $resolvedPrivatePythonRuntimeDirectory `
                -PathType Container
        )
    ) {
        throw (
            "The private Python runtime directory was not found: " +
            $resolvedPrivatePythonRuntimeDirectory
        )
    }

    $privateRuntimePython = Join-Path `
        $resolvedPrivatePythonRuntimeDirectory `
        "python.exe"

    if (
        -not (
            Test-Path `
                -LiteralPath $privateRuntimePython `
                -PathType Leaf
        )
    ) {
        throw (
            "The private Python runtime does not contain python.exe: " +
            $resolvedPrivatePythonRuntimeDirectory
        )
    }

    $privateRuntimePathFiles = @(
        Get-ChildItem `
            -LiteralPath $resolvedPrivatePythonRuntimeDirectory `
            -Filter "python*._pth" `
            -File `
            -ErrorAction Stop
    )

    if ($privateRuntimePathFiles.Count -ne 1) {
        throw (
            "The private Python runtime must contain exactly one " +
            "python path configuration file."
        )
    }

    $privateRuntimeSitePackages = Join-Path `
        $resolvedPrivatePythonRuntimeDirectory `
        "Lib\site-packages"

    if (
        -not (
            Test-Path `
                -LiteralPath $privateRuntimeSitePackages `
                -PathType Container
        )
    ) {
        throw (
            "The private Python runtime does not contain " +
            "Lib\site-packages: " +
            $resolvedPrivatePythonRuntimeDirectory
        )
    }
}

$resolvedVendorAssetDirectory = $null

if ($VendorAssetDirectory) {
    $resolvedVendorAssetDirectory = (
        Resolve-Path `
            -LiteralPath $VendorAssetDirectory `
            -ErrorAction Stop
    ).Path

    if (
        -not (
            Test-Path `
                -LiteralPath $resolvedVendorAssetDirectory `
                -PathType Container
        )
    ) {
        throw (
            "The staged vendor asset directory was not found: " +
            $resolvedVendorAssetDirectory
        )
    }

    $vendorCaddyExecutable = Join-Path `
        $resolvedVendorAssetDirectory `
        "caddy\caddy.exe"

    $vendorWinSWExecutable = Join-Path `
        $resolvedVendorAssetDirectory `
        "winsw\WinSW-x64.exe"

    $vendorVersionMetadata = Join-Path `
        $resolvedVendorAssetDirectory `
        "versions.json"

    $vendorHashManifest = Join-Path `
        $resolvedVendorAssetDirectory `
        "SHA256SUMS.txt"

    $requiredVendorPaths = @(
        $vendorCaddyExecutable,
        $vendorWinSWExecutable,
        $vendorVersionMetadata,
        $vendorHashManifest
    )

    foreach ($requiredVendorPath in $requiredVendorPaths) {
        if (
            -not (
                Test-Path `
                    -LiteralPath $requiredVendorPath `
                    -PathType Leaf
            )
        ) {
            throw (
                "A required staged vendor asset was not found: " +
                $requiredVendorPath
            )
        }
    }

    $vendorMetadata = Get-Content `
        -LiteralPath $vendorVersionMetadata `
        -Raw |
    ConvertFrom-Json

    if ($vendorMetadata.schema_version -ne 1) {
        throw (
            "Unsupported staged vendor metadata schema version: " +
            $vendorMetadata.schema_version
        )
    }

    if (
        [string]::IsNullOrWhiteSpace(
            [string]$vendorMetadata.caddy.version
        )
    ) {
        throw "The staged vendor metadata does not contain a Caddy version."
    }

    if (
        [string]::IsNullOrWhiteSpace(
            [string]$vendorMetadata.winsw.version
        )
    ) {
        throw "The staged vendor metadata does not contain a WinSW version."
    }
}

if (
    (Test-Path -LiteralPath $InstallDirectory) `
        -and -not $Force
) {
    $existingItems = Get-ChildItem `
        -LiteralPath $InstallDirectory `
        -Force `
        -ErrorAction SilentlyContinue |
    Where-Object {
        $_.Name -ne "Service"
    }

    if ($existingItems) {
        throw (
            "The production install directory contains application files. " +
            "Use -Force only after confirming it is safe to replace."
        )
    }
}

$stagingRoot = Join-Path `
([System.IO.Path]::GetTempPath()) `
("CareQueue-Install-" + [guid]::NewGuid().ToString("N"))

$stagingInstallDirectory = Join-Path `
    $stagingRoot `
    "CareQueue"

$stagingLicenseNoticePath = Join-Path `
    $stagingInstallDirectory `
    "LICENSE"

$stagingLicenseTextsDirectory = Join-Path `
    $stagingInstallDirectory `
    "LICENSES"

$stagingBackendDirectory = Join-Path `
    $stagingInstallDirectory `
    "backend"

$stagingFrontendDirectory = Join-Path `
    $stagingInstallDirectory `
    "frontend"

$stagingFrontendBuildDirectory = Join-Path `
    $stagingFrontendDirectory `
    "dist"

$stagingDeploymentDirectory = Join-Path `
    $stagingInstallDirectory `
    "deployment"

$stagingRuntimeDirectory = Join-Path `
    $stagingInstallDirectory `
    "runtime"

$stagingPythonRuntimeDirectory = Join-Path `
    $stagingRuntimeDirectory `
    "python"

$stagingVendorDirectory = Join-Path `
    $stagingInstallDirectory `
    "vendor"

$stagingCaddyDirectory = Join-Path `
    $stagingVendorDirectory `
    "caddy"

$stagingServiceDirectory = Join-Path `
    $stagingInstallDirectory `
    "Service"

$sourceFrontendDirectory = Join-Path `
    $resolvedSourceDirectory `
    "frontend"

$sourceBackendDirectory = Join-Path `
    $resolvedSourceDirectory `
    "backend"

$previousApiBaseUrl = $env:VITE_AUTHSTATUS_API_BASE_URL
$previousLegacyApiBaseUrl = $env:VITE_API_BASE_URL

$frontendEnvironmentFiles = @(
    ".env",
    ".env.local",
    ".env.production",
    ".env.production.local"
)

$temporarilyMovedEnvironmentFiles = @()

$apiServiceWasStoppedForUpgrade = $false
$caddyServiceWasStoppedForUpgrade = $false
$serviceStatesRestored = $false
$securityMigrationStarted = $false

try {

    New-Item `
        -ItemType Directory `
        -Path $stagingLicenseTextsDirectory `
        -Force | Out-Null

    New-Item `
        -ItemType Directory `
        -Path $stagingBackendDirectory `
        -Force | Out-Null

    New-Item `
        -ItemType Directory `
        -Path $stagingFrontendBuildDirectory `
        -Force | Out-Null

    New-Item `
        -ItemType Directory `
        -Path $stagingDeploymentDirectory `
        -Force | Out-Null

    if ($resolvedFrontendBuildDirectory) {
        Write-Host "Using the supplied prebuilt production frontend..."

        $frontendBuildDirectory = $resolvedFrontendBuildDirectory
    }
    else {
        Write-Host "Building the production frontend..."

        Push-Location $sourceFrontendDirectory

        try {
            foreach ($environmentFileName in $frontendEnvironmentFiles) {
                $environmentFilePath = Join-Path `
                    $sourceFrontendDirectory `
                    $environmentFileName

                if (
                    Test-Path `
                        -LiteralPath $environmentFilePath `
                        -PathType Leaf
                ) {
                    $temporaryEnvironmentFilePath = (
                        $environmentFilePath +
                        ".carequeue-production-backup"
                    )

                    Move-Item `
                        -LiteralPath $environmentFilePath `
                        -Destination $temporaryEnvironmentFilePath `
                        -Force

                    $temporarilyMovedEnvironmentFiles += (
                        [PSCustomObject]@{
                            OriginalPath  = $environmentFilePath
                            TemporaryPath = $temporaryEnvironmentFilePath
                        }
                    )
                }
            }

            Remove-Item `
                Env:VITE_AUTHSTATUS_API_BASE_URL `
                -ErrorAction SilentlyContinue

            Remove-Item `
                Env:VITE_API_BASE_URL `
                -ErrorAction SilentlyContinue

            Invoke-ExternalCommand `
                -Executable "npm" `
                -Arguments @("ci") `
                -FailureMessage (
                "Frontend dependency installation failed."
            )

            Invoke-ExternalCommand `
                -Executable "npm" `
                -Arguments @("run", "build") `
                -FailureMessage "Frontend production build failed."
        }
        finally {
            foreach (
                $movedEnvironmentFile in
                $temporarilyMovedEnvironmentFiles
            ) {
                if (
                    Test-Path `
                        -LiteralPath $movedEnvironmentFile.TemporaryPath `
                        -PathType Leaf
                ) {
                    Move-Item `
                        -LiteralPath $movedEnvironmentFile.TemporaryPath `
                        -Destination $movedEnvironmentFile.OriginalPath `
                        -Force
                }
            }

            Pop-Location
        }

        $frontendBuildDirectory = Join-Path `
            $sourceFrontendDirectory `
            "dist"
    }
    if (
        -not (
            Test-Path `
                -LiteralPath $frontendBuildDirectory `
                -PathType Container
        )
    ) {
        throw "The frontend production build directory was not created."
    }

    if (
        -not (
            Test-Path `
                -LiteralPath (
                Join-Path $frontendBuildDirectory "index.html"
            ) `
                -PathType Leaf
        )
    ) {
        throw "The frontend production build does not contain index.html."
    }

    Copy-Item `
        -Path (Join-Path $frontendBuildDirectory "*") `
        -Destination $stagingFrontendBuildDirectory `
        -Recurse `
        -Force

    Write-Host "Copying backend production files..."

    Copy-Item `
        -LiteralPath (
        Join-Path $sourceBackendDirectory "authstatus_api"
    ) `
        -Destination $stagingBackendDirectory `
        -Recurse `
        -Force

    Copy-Item `
        -LiteralPath (
        Join-Path $sourceBackendDirectory "scripts"
    ) `
        -Destination $stagingBackendDirectory `
        -Recurse `
        -Force

    Copy-Item `
        -LiteralPath (
        Join-Path $sourceBackendDirectory "requirements.txt"
    ) `
        -Destination $stagingBackendDirectory `
        -Force

    Copy-Item `
        -LiteralPath (
        Join-Path $resolvedSourceDirectory "deployment\windows"
    ) `
        -Destination $stagingDeploymentDirectory `
        -Recurse `
        -Force

    Write-Host "Copying CareQFlow licensing files..."

    Copy-Item `
        -LiteralPath (
        Join-Path `
            $resolvedSourceDirectory `
            "LICENSE"
    ) `
        -Destination $stagingLicenseNoticePath `
        -Force
        
    Copy-Item `
        -Path (
        Join-Path `
            $resolvedSourceDirectory `
            "LICENSES\*"
    ) `
        -Destination $stagingLicenseTextsDirectory `
        -Recurse `
        -Force

    if ($resolvedPrivatePythonRuntimeDirectory) {
        Write-Host "Copying the private Python runtime..."

        New-Item `
            -ItemType Directory `
            -Path $stagingPythonRuntimeDirectory `
            -Force | Out-Null

        Copy-Item `
            -Path (
            Join-Path `
                $resolvedPrivatePythonRuntimeDirectory `
                "*"
        ) `
            -Destination $stagingPythonRuntimeDirectory `
            -Recurse `
            -Force

        $stagedPrivatePythonExecutable = Join-Path `
            $stagingPythonRuntimeDirectory `
            "python.exe"

        if (
            -not (
                Test-Path `
                    -LiteralPath $stagedPrivatePythonExecutable `
                    -PathType Leaf
            )
        ) {
            throw (
                "The staged private Python runtime does not contain " +
                "python.exe."
            )
        }
    }

    if ($resolvedVendorAssetDirectory) {
        Write-Host "Copying the staged vendor binaries..."

        New-Item `
            -ItemType Directory `
            -Path $stagingCaddyDirectory `
            -Force | Out-Null

        New-Item `
            -ItemType Directory `
            -Path $stagingServiceDirectory `
            -Force | Out-Null

        Copy-Item `
            -LiteralPath $vendorCaddyExecutable `
            -Destination (
            Join-Path $stagingCaddyDirectory "caddy.exe"
        ) `
            -Force

        Copy-Item `
            -LiteralPath $vendorWinSWExecutable `
            -Destination (
            Join-Path $stagingServiceDirectory "CareQueueApi.exe"
        ) `
            -Force

        Copy-Item `
            -LiteralPath $vendorWinSWExecutable `
            -Destination (
            Join-Path $stagingServiceDirectory "CareQueueCaddy.exe"
        ) `
            -Force

        Copy-Item `
            -LiteralPath $vendorVersionMetadata `
            -Destination (
            Join-Path $stagingVendorDirectory "versions.json"
        ) `
            -Force

        Copy-Item `
            -LiteralPath $vendorHashManifest `
            -Destination (
            Join-Path $stagingVendorDirectory "SHA256SUMS.txt"
        ) `
            -Force

        $stagedCaddyExecutable = Join-Path `
            $stagingCaddyDirectory `
            "caddy.exe"

        $stagedApiServiceExecutable = Join-Path `
            $stagingServiceDirectory `
            "CareQueueApi.exe"

        $stagedCaddyServiceExecutable = Join-Path `
            $stagingServiceDirectory `
            "CareQueueCaddy.exe"

        $stagedVendorExecutables = @(
            $stagedCaddyExecutable,
            $stagedApiServiceExecutable,
            $stagedCaddyServiceExecutable
        )

        foreach ($stagedVendorExecutable in $stagedVendorExecutables) {
            if (
                -not (
                    Test-Path `
                        -LiteralPath $stagedVendorExecutable `
                        -PathType Leaf
                )
            ) {
                throw (
                    "A staged vendor executable was not created: " +
                    $stagedVendorExecutable
                )
            }
        }
    }

    Write-Host "Preparing the production Caddy configuration..."

    $stagedCaddyfile = Join-Path `
        $stagingDeploymentDirectory `
        "windows\Caddyfile"

    if (
        -not (
            Test-Path `
                -LiteralPath $stagedCaddyfile `
                -PathType Leaf
        )
    ) {
        throw "The staged Windows Caddyfile was not found."
    }

    $caddyConfiguration = Get-Content `
        -LiteralPath $stagedCaddyfile `
        -Raw

    if (
        -not $caddyConfiguration.Contains(
            "careqflow.example.com"
        )
    ) {
        throw (
            "The staged Caddyfile does not contain the expected " +
            "hostname placeholder."
        )
    }

    $caddySiteAddresses = @(
        "careqflow.local"
        $applicationUri.Authority
    ) |
    Select-Object -Unique
    
    $caddySiteAddressText = (
        $caddySiteAddresses -join ", "
    )
    
    $caddyConfiguration = $caddyConfiguration.Replace(
        "careqflow.example.com",
        $caddySiteAddressText
    )

    Set-Content `
        -LiteralPath $stagedCaddyfile `
        -Value $caddyConfiguration `
        -Encoding UTF8

    Write-Host "Preparing production runtime directories..."

    $configDirectory = Join-Path `
        $DataDirectory `
        "Config"

    $databaseDirectory = Join-Path `
        $DataDirectory `
        "Data"

    $backupDirectory = Join-Path `
        $DataDirectory `
        "Backups"

    $restoreDirectory = Join-Path `
        $DataDirectory `
        "Restores"

    $logDirectory = Join-Path `
        $DataDirectory `
        "Logs"

    $apiLogDirectory = Join-Path `
        $logDirectory `
        "Api"

    $recoveryDirectory = Join-Path `
        $DataDirectory `
        "Recovery"

    $caddyServiceWasStoppedForUpgrade = Stop-CareQueueService `
        -Name "CareQueueCaddy" `
        -DisplayName "CareQFlow HTTPS service"

    $apiServiceWasStoppedForUpgrade = Stop-CareQueueService `
        -Name "CareQueueApi" `
        -DisplayName "CareQFlow API service"

    $securityMigrationStarted = $true
    # Prevent an automatic legacy LocalSystem restart during an interrupted migration.
    foreach ($name in @('CareQueueApi', 'CareQueueCaddy')) {
        if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
            Set-Service -Name $name -StartupType Disabled -ErrorAction Stop
        }
    }
    Suspend-CareQFlowBackupTasks
    New-Item -ItemType Directory -Path $DataDirectory -Force | Out-Null
    if (-not $SkipPermissionHardening) {
        Assert-CareQFlowRegularTree -Path $DataDirectory
        if (Test-Path -LiteralPath $InstallDirectory) { Assert-CareQFlowRegularTree -Path $InstallDirectory }
        Protect-CareQFlowRuntimeDirectory -Path $DataDirectory
    }

    $runtimeDirectories = @(
        $DataDirectory,
        $configDirectory,
        $databaseDirectory,
        $backupDirectory,
        $restoreDirectory,
        $logDirectory,
        $apiLogDirectory,
        $recoveryDirectory
    )

    foreach ($runtimeDirectory in $runtimeDirectories) {
        New-Item `
            -ItemType Directory `
            -Path $runtimeDirectory `
            -Force | Out-Null
    }

    $environmentFile = Join-Path `
        $configDirectory `
        "carequeue.env"

    $databasePath = Join-Path `
        $databaseDirectory `
        "auth_tracker.sqlcipher.db"

    $installStatePath = Join-Path `
        $configDirectory `
        "install-state.json"

    if (
        Test-Path `
            -LiteralPath $environmentFile `
            -PathType Leaf
    ) {
        Write-Host (
            "An existing production environment file was found. " +
            "Its secrets and settings will be preserved."
        )
    
        $existingEnvironmentLines = @(
            Get-Content `
                -LiteralPath $environmentFile
        )

        $hasInitialAdminSetupToken = @(
            $existingEnvironmentLines |
            Where-Object {
                $_ -match '^AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=.+$'
            }
        ).Count -gt 0
    
        $currentCorsOrigins = ConvertTo-Json `
            -InputObject $applicationOrigins `
            -Compress
    
        $singleApplicationOriginCors = ConvertTo-Json `
            -InputObject @($normalizedApplicationOrigin) `
            -Compress
    
        $migratedEnvironmentLines = @(
            $existingEnvironmentLines |
            Where-Object {
                $_ -notmatch (
                    '^AUTHSTATUS_ALLOW_UNSAFE_DATABASE_PATH=' +
                    '|^AUTHSTATUS_ALLOW_UNSAFE_STORAGE_PATHS=' +
                    '|^AUTHSTATUS_PRODUCTION_DATA_ROOT=' +
                    '|^AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=\s*$'
                )
            } |
            ForEach-Object {
                if (
                    $_ -eq (
                        'AUTHSTATUS_CORS_ORIGINS=' +
                        '["https://carequeue.local"]'
                    ) `
                        -or $_ -eq (
                        'AUTHSTATUS_CORS_ORIGINS=' +
                        '["https://careqflow.local"]'
                    ) `
                        -or $_ -eq 'AUTHSTATUS_CORS_ORIGINS="https://careqflow.local"' `
                        -or $_ -eq 'AUTHSTATUS_CORS_ORIGINS="https://carequeue.local"' `
                        -or $_ -eq (
                        'AUTHSTATUS_CORS_ORIGINS=' +
                        $singleApplicationOriginCors
                    )
                ) {
                    "AUTHSTATUS_CORS_ORIGINS=$currentCorsOrigins"
                }
                else {
                    $_
                }
            }
        )
    
        $migratedEnvironmentLines += (
            "AUTHSTATUS_PRODUCTION_DATA_ROOT=$DataDirectory"
        )

        if (-not $hasInitialAdminSetupToken) {
            Write-Host (
                "Generating initial administrator setup authorization token..."
            )
        
            $initialAdminSetupToken = New-RandomSecret -ByteCount 48
        
            $migratedEnvironmentLines += (
                "AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=" +
                $initialAdminSetupToken
            )
        }
    
        Set-Content `
            -LiteralPath $environmentFile `
            -Value $migratedEnvironmentLines `
            -Encoding UTF8
    
        Write-Host (
            "Production path configuration was migrated to the " +
            "trusted data root."
        )
    }
    else {
        if (Test-Path -LiteralPath $databasePath) {
            throw "The existing CareQFlow database requires its original production configuration. Restore it before retrying."
        }

        Write-Host "Generating independent production encryption keys..."

        $fieldEncryptionKey = New-FernetKey
        $backupEncryptionKey = New-FernetKey
        $sqlCipherKey = New-RandomSecret -ByteCount 48
        $initialAdminSetupToken = New-RandomSecret -ByteCount 48

        if ($fieldEncryptionKey -eq $backupEncryptionKey) {
            throw "Generated encryption keys must be independent."
        }

        $corsOrigins = ConvertTo-Json `
            -InputObject $applicationOrigins `
            -Compress

        $environmentContent = @"
AUTHSTATUS_APP_ENVIRONMENT=production
AUTHSTATUS_ENCRYPTION_KEY=$fieldEncryptionKey
AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=$initialAdminSetupToken
AUTHSTATUS_SQLCIPHER_KEY=$sqlCipherKey
AUTHSTATUS_BACKUP_ENCRYPTION_KEY=$backupEncryptionKey
AUTHSTATUS_DATABASE_PATH=$databasePath
AUTHSTATUS_PRODUCTION_DATA_ROOT=$DataDirectory
AUTHSTATUS_BACKUP_DIRECTORY=$backupDirectory
AUTHSTATUS_BACKUP_RETENTION_DAYS=90
AUTHSTATUS_BACKUP_MINIMUM_COUNT=5
AUTHSTATUS_RESTORE_DIRECTORY=$restoreDirectory
AUTHSTATUS_CORS_ORIGINS=$corsOrigins
AUTHSTATUS_SESSION_COOKIE_SECURE=true
AUTHSTATUS_SESSION_COOKIE_NAME=carequeue_session
AUTHSTATUS_CSRF_COOKIE_NAME=carequeue_csrf
AUTHSTATUS_CSRF_HEADER_NAME=X-CSRF-Token
"@

        Set-Content `
            -LiteralPath $environmentFile `
            -Value $environmentContent `
            -Encoding UTF8
    }



    Write-Host "Installing staged application files..."

    New-Item `
        -ItemType Directory `
        -Path $InstallDirectory `
        -Force | Out-Null

    $installedLicenseNoticePath = Join-Path `
        $InstallDirectory `
        "LICENSE"
    
    $installedLicenseTextsDirectory = Join-Path `
        $InstallDirectory `
        "LICENSES"

    $installedBackendDirectory = Join-Path `
        $InstallDirectory `
        "backend"

    $installedFrontendDirectory = Join-Path `
        $InstallDirectory `
        "frontend"

    $installedDeploymentDirectory = Join-Path `
        $InstallDirectory `
        "deployment"

    $installedRuntimeDirectory = Join-Path `
        $InstallDirectory `
        "runtime"

    $installedPrivatePythonDirectory = Join-Path `
        $installedRuntimeDirectory `
        "python"

    $installedVendorDirectory = Join-Path `
        $InstallDirectory `
        "vendor"

    $installedCaddyDirectory = Join-Path `
        $installedVendorDirectory `
        "caddy"

    $installedCaddyExecutable = Join-Path `
        $installedCaddyDirectory `
        "caddy.exe"

    $installedServiceDirectory = Join-Path `
        $InstallDirectory `
        "Service"

    $replaceableDirectories = @(
        $installedLicenseTextsDirectory,
        $installedBackendDirectory,
        $installedFrontendDirectory,
        $installedDeploymentDirectory
    )

    if ($resolvedPrivatePythonRuntimeDirectory) {
        $replaceableDirectories += $installedRuntimeDirectory
    }

    if ($resolvedVendorAssetDirectory) {
        $replaceableDirectories += $installedVendorDirectory
    }

    foreach ($replaceableDirectory in $replaceableDirectories) {
        if (Test-Path -LiteralPath $replaceableDirectory) {
            if (-not $Force) {
                throw (
                    "Existing application directory cannot be replaced " +
                    "without -Force: $replaceableDirectory"
                )
            }

            Remove-Item `
                -LiteralPath $replaceableDirectory `
                -Recurse `
                -Force
        }
    }

    if (
        Test-Path `
            -LiteralPath $installedLicenseNoticePath
    ) {
        if (-not $Force) {
            throw (
                "Existing application license notice cannot be replaced " +
                "without -Force: $installedLicenseNoticePath"
            )
        }
    
        Remove-Item `
            -LiteralPath $installedLicenseNoticePath `
            -Force
    }

    Copy-Item `
        -LiteralPath $stagingLicenseNoticePath `
        -Destination $InstallDirectory `
        -Force

    Copy-Item `
        -LiteralPath $stagingLicenseTextsDirectory `
        -Destination $InstallDirectory `
        -Recurse `
        -Force

    Copy-Item `
        -LiteralPath $stagingBackendDirectory `
        -Destination $InstallDirectory `
        -Recurse `
        -Force

    Copy-Item `
        -LiteralPath $stagingFrontendDirectory `
        -Destination $InstallDirectory `
        -Recurse `
        -Force

    Copy-Item `
        -LiteralPath $stagingDeploymentDirectory `
        -Destination $InstallDirectory `
        -Recurse `
        -Force

    if ($resolvedPrivatePythonRuntimeDirectory) {
        Copy-Item `
            -LiteralPath $stagingRuntimeDirectory `
            -Destination $InstallDirectory `
            -Recurse `
            -Force
    }

    if ($resolvedVendorAssetDirectory) {
        Copy-Item `
            -LiteralPath $stagingVendorDirectory `
            -Destination $InstallDirectory `
            -Recurse `
            -Force

        New-Item `
            -ItemType Directory `
            -Path $installedServiceDirectory `
            -Force | Out-Null

        Copy-Item `
            -LiteralPath (
            Join-Path `
                $stagingServiceDirectory `
                "CareQueueApi.exe"
        ) `
            -Destination (
            Join-Path `
                $installedServiceDirectory `
                "CareQueueApi.exe"
        ) `
            -Force

        Copy-Item `
            -LiteralPath (
            Join-Path `
                $stagingServiceDirectory `
                "CareQueueCaddy.exe"
        ) `
            -Destination (
            Join-Path `
                $installedServiceDirectory `
                "CareQueueCaddy.exe"
        ) `
            -Force
    }

    if ($resolvedVendorAssetDirectory) {
        Write-Host "Validating the installed vendor binaries..."

        $installedApiServiceExecutable = Join-Path `
            $installedServiceDirectory `
            "CareQueueApi.exe"

        $installedCaddyServiceExecutable = Join-Path `
            $installedServiceDirectory `
            "CareQueueCaddy.exe"

        $installedVendorExecutables = @(
            $installedCaddyExecutable,
            $installedApiServiceExecutable,
            $installedCaddyServiceExecutable
        )

        foreach ($installedVendorExecutable in $installedVendorExecutables) {
            if (
                -not (
                    Test-Path `
                        -LiteralPath $installedVendorExecutable `
                        -PathType Leaf
                )
            ) {
                throw (
                    "An installed vendor executable was not found: " +
                    $installedVendorExecutable
                )
            }
        }

        $installedCaddyVersion = (
            & $installedCaddyExecutable version
        ).Trim()

        if ($LASTEXITCODE -ne 0) {
            throw (
                "The installed Caddy executable failed version validation."
            )
        }

        $expectedInstalledCaddyVersion = (
            "v" + [string]$vendorMetadata.caddy.version + " "
        )

        if (
            -not $installedCaddyVersion.StartsWith(
                $expectedInstalledCaddyVersion,
                [System.StringComparison]::Ordinal
            )
        ) {
            throw (
                "The installed Caddy version does not match the staged " +
                "vendor metadata. Output: $installedCaddyVersion"
            )
        }

        $installedWinSWVersion = (
            Get-Item `
                -LiteralPath $installedApiServiceExecutable
        ).VersionInfo.FileVersion

        if (
            -not $installedWinSWVersion.StartsWith(
                ([string]$vendorMetadata.winsw.version + "."),
                [System.StringComparison]::Ordinal
            )
        ) {
            throw (
                "The installed WinSW version does not match the staged " +
                "vendor metadata. File version: $installedWinSWVersion"
            )
        }
    }

    if ($resolvedPrivatePythonRuntimeDirectory) {
        Write-Host "Using the installed private Python runtime..."

        $installedPythonExecutable = Join-Path `
            $installedPrivatePythonDirectory `
            "python.exe"

        if (
            -not (
                Test-Path `
                    -LiteralPath $installedPythonExecutable `
                    -PathType Leaf
            )
        ) {
            throw (
                "The installed private Python executable was not found at: " +
                $installedPythonExecutable
            )
        }

        Invoke-ExternalCommand `
            -Executable $installedPythonExecutable `
            -Arguments @(
            "-c",
            (
                "import cryptography; " +
                "import fastapi; " +
                "import pydantic; " +
                "import uvicorn; " +
                "print('CareQFlow private Python runtime validated.')"
            )
        ) `
            -FailureMessage (
            "The installed private Python runtime could not import " +
            "required packages."
        )
    }
    else {
        Write-Host "Creating the production Python environment..."

        $installedVirtualEnvironment = Join-Path `
            $installedBackendDirectory `
            ".venv"

        Invoke-ExternalCommand `
            -Executable $PythonExecutable `
            -Arguments @(
            "-m",
            "venv",
            $installedVirtualEnvironment
        ) `
            -FailureMessage (
            "Production virtual environment creation failed."
        )

        $installedPythonExecutable = Join-Path `
            $installedVirtualEnvironment `
            "Scripts\python.exe"

        if (
            -not (
                Test-Path `
                    -LiteralPath $installedPythonExecutable `
                    -PathType Leaf
            )
        ) {
            throw (
                "The production Python executable was not created at: " +
                $installedPythonExecutable
            )
        }

        $installedRequirementsFile = Join-Path `
            $installedBackendDirectory `
            "requirements.txt"

        Write-Host "Installing production backend dependencies..."

        if ($resolvedBackendWheelDirectory) {
            Write-Host "Using packaged offline backend dependencies..."

            Invoke-ExternalCommand `
                -Executable $installedPythonExecutable `
                -Arguments @(
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--no-input",
                "--no-index",
                "--find-links",
                $resolvedBackendWheelDirectory,
                "--requirement",
                $installedRequirementsFile
            ) `
                -FailureMessage (
                "Offline production backend dependency installation failed."
            )
        }
        else {
            Write-Host "Using the configured Python package index..."

            Invoke-ExternalCommand `
                -Executable $installedPythonExecutable `
                -Arguments @(
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--no-input",
                "--upgrade",
                "pip"
            ) `
                -FailureMessage "Production pip upgrade failed."

            Invoke-ExternalCommand `
                -Executable $installedPythonExecutable `
                -Arguments @(
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--no-input",
                "--requirement",
                $installedRequirementsFile
            ) `
                -FailureMessage (
                "Production backend dependency installation failed."
            )
        }
    }

    Write-Host "Validating the installed backend..."

    $environmentLines = Get-Content `
        -LiteralPath $environmentFile

    foreach ($environmentLine in $environmentLines) {
        $line = $environmentLine.Trim()

        if (
            -not $line `
                -or $line.StartsWith("#") `
                -or -not $line.Contains("=")
        ) {
            continue
        }

        $name, $value = $line.Split("=", 2)

        $name = $name.Trim()
        $value = $value.Trim()

        if ($name) {
            if ($name -cnotmatch '^AUTHSTATUS_[A-Z0-9_]+$') {
                throw "Unsupported variable in CareQFlow production environment."
            }
            [Environment]::SetEnvironmentVariable(
                $name,
                $value,
                [EnvironmentVariableTarget]::Process
            )
        }
    }

    $backendValidationScript = @'
import re
import sys
import traceback

try:
    import authstatus_api.main
    import uvicorn
    from authstatus_api.pdf_intake.ocr import validate_ocr_runtime
    validate_ocr_runtime()
except Exception as exc:
    print("CareQFlow backend validation failed.", flush=True)
    print("Traceback (most recent call last; values omitted):", flush=True)
    for frame in traceback.extract_tb(exc.__traceback__):
        print(f"  {frame.filename}:{frame.lineno} in {frame.name}", flush=True)
    print(f"Exception: {type(exc).__module__}.{type(exc).__name__}", flush=True)
    validation_error = getattr(sys.modules.get("pydantic"), "ValidationError", None)
    if validation_error is not None and isinstance(exc, validation_error):
        for error in exc.errors(include_input=False, include_context=False, include_url=False):
            location = error["loc"]
            field = location[0] if location else "settings"
            if not isinstance(field, str) or not re.fullmatch(r"AUTHSTATUS_[A-Z0-9_]+", field):
                field = "settings"
            print(f"  Field: {field}; error type: {error['type']}", flush=True)
    if isinstance(exc, ModuleNotFoundError) and re.fullmatch(r"[a-zA-Z0-9_.]+", exc.name or ""):
        print(f"  Missing module: {exc.name}", flush=True)
    sys.exit(1)

print('CareQFlow production backend validated.')
'@
    $encodedBackendValidation = [Convert]::ToBase64String(
        [Text.Encoding]::UTF8.GetBytes($backendValidationScript)
    )

    Push-Location $installedBackendDirectory

    try {
        Invoke-ExternalCommand `
            -Executable $installedPythonExecutable `
            -Arguments @(
            "-c",
            "import base64; exec(base64.b64decode('$encodedBackendValidation'))"
        ) `
            -FailureMessage (
            "The installed CareQFlow backend could not be imported."
        )
    }
    finally {
        Pop-Location
    }

    $networkAccessScript = Join-Path `
        $installedDeploymentDirectory `
        "windows\networking\Set-CareQFlowNetworkAccess.ps1"

    if (
        -not (
            Test-Path `
                -LiteralPath $networkAccessScript `
                -PathType Leaf
        )
    ) {
        throw (
            "The installed CareQFlow network access script was not found: " +
            $networkAccessScript
        )
    }

    Write-Host "Configuring CareQFlow network access: $NetworkMode..."

    & powershell.exe `
        -NoProfile `
        -NonInteractive `
        -ExecutionPolicy Bypass `
        -File $networkAccessScript `
        -NetworkMode $NetworkMode `
        -ApplicationOrigin $normalizedApplicationOrigin `
        -CaddyExecutable $installedCaddyExecutable

    if ($LASTEXITCODE -ne 0) {
        throw (
            "CareQFlow network access configuration failed. " +
            "Exit code: $LASTEXITCODE"
        )
    }

    Write-Host "Writing CareQFlow installation state..."

    $installationState = [ordered]@{
        schema_version     = 1
        installed_version  = $ReleaseVersion
        installation_completed = $false
        package_platform   = "windows"
        application_origin = $normalizedApplicationOrigin
        network_mode       = $NetworkMode
        install_directory  = $InstallDirectory
        data_directory     = $DataDirectory
    }

    $temporaryInstallStatePath = "$installStatePath.tmp"

    $installationState |
    ConvertTo-Json `
        -Depth 4 |
    Set-Content `
        -LiteralPath $temporaryInstallStatePath `
        -Encoding UTF8

    Move-Item `
        -LiteralPath $temporaryInstallStatePath `
        -Destination $installStatePath `
        -Force

    Write-Host (
        "Installed CareQFlow version metadata written: " +
        $ReleaseVersion
    )

    if (-not $SkipPermissionHardening) {
        Protect-CareQFlowRuntimeDirectory -Path $DataDirectory
        Get-Content -LiteralPath $environmentFile -TotalCount 1 -ErrorAction Stop | Out-Null
    }

    Set-CareQFlowServiceFilesystemPolicy -InstallDirectory $InstallDirectory -DataDirectory $DataDirectory
    foreach ($name in @("CareQueueApi", "CareQueueCaddy")) {
        if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
            Copy-Item -LiteralPath (Join-Path $installedDeploymentDirectory "windows\$name.xml") `
                -Destination (Join-Path $installedServiceDirectory "$name.xml") -Force
            Set-CareQFlowVirtualServiceAccount -Name $name
        }
    }

    foreach ($name in @('CareQueueApi', 'CareQueueCaddy')) {
        if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
            Set-Service -Name $name -StartupType Manual -ErrorAction Stop
        }
    }

    if (-not $DeferServiceActivation -and $apiServiceWasStoppedForUpgrade) {
        Start-CareQueueService `
            -Name "CareQueueApi" `
            -DisplayName "CareQFlow API service"
    }

    if (-not $DeferServiceActivation -and $caddyServiceWasStoppedForUpgrade) {
        Start-CareQueueService `
            -Name "CareQueueCaddy" `
            -DisplayName "CareQFlow HTTPS service"
    }

    # Replace the old privileged task only after the task-specific ACL is prepared.
    if (-not $DeferServiceActivation -and (Get-Service -Name CareQueueApi -ErrorAction SilentlyContinue)) {
        & (Join-Path $installedDeploymentDirectory 'windows\install-backup-task.ps1') `
            -InstallDirectory $InstallDirectory -BackupDirectory $backupDirectory -EnvironmentFile $environmentFile
        foreach ($name in @('CareQueueApi', 'CareQueueCaddy')) {
            if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
                Set-Service -Name $name -StartupType Automatic -ErrorAction Stop
            }
        }
    }
    $serviceStatesRestored = $true



    Write-Host ""
    Write-Host "CareQFlow production files installed successfully."
    Write-Host "Application directory: $InstallDirectory"
    Write-Host "Runtime data directory: $DataDirectory"
    Write-Host "Environment file: $environmentFile"
    Write-Host "Application origin: $normalizedApplicationOrigin"
    Write-Host ""
    if ($DeferServiceActivation) {
        Write-Host 'Service activation and backup registration deferred to the installer wrapper.'
    }
    elseif (
        $apiServiceWasStoppedForUpgrade `
            -or $caddyServiceWasStoppedForUpgrade
    ) {
        Write-Host (
            "The original API and Caddy service running states " +
            "were restored."
        )
    }
    else {
        Write-Host (
            "No running CareQFlow services required restoration."
        )
    }
}
finally {
    if (-not $serviceStatesRestored -and -not $securityMigrationStarted) {
        if ($apiServiceWasStoppedForUpgrade) {
            try {
                Start-CareQueueService `
                    -Name "CareQueueApi" `
                    -DisplayName "CareQFlow API service"
            }
            catch {
                Write-Warning (
                    "The CareQFlow API service could not be " +
                    "restored after the installation failure: " +
                    $_.Exception.Message
                )
            }
        }

        if ($caddyServiceWasStoppedForUpgrade) {
            try {
                Start-CareQueueService `
                    -Name "CareQueueCaddy" `
                    -DisplayName "CareQFlow HTTPS service"
            }
            catch {
                Write-Warning (
                    "The CareQFlow HTTPS service could not be " +
                    "restored after the installation failure: " +
                    $_.Exception.Message
                )
            }
        }
    }
    if ($null -ne $previousApiBaseUrl) {
        $env:VITE_AUTHSTATUS_API_BASE_URL = $previousApiBaseUrl
    }
    else {
        Remove-Item `
            Env:VITE_AUTHSTATUS_API_BASE_URL `
            -ErrorAction SilentlyContinue
    }

    if ($null -ne $previousLegacyApiBaseUrl) {
        $env:VITE_API_BASE_URL = $previousLegacyApiBaseUrl
    }
    else {
        Remove-Item `
            Env:VITE_API_BASE_URL `
            -ErrorAction SilentlyContinue
    }

    if (Test-Path -LiteralPath $stagingRoot) {
        Remove-Item `
            -LiteralPath $stagingRoot `
            -Recurse `
            -Force `
            -ErrorAction SilentlyContinue
    }
}