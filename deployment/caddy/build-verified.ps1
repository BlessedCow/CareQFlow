[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$OutputDirectory,

    [ValidateSet("windows", "linux")]
    [string]$Target = "windows"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $OutputDirectory) {
    throw "Use a new output directory for each build."
}
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$source = Join-Path $OutputDirectory "source"
New-Item -ItemType Directory -Path $source | Out-Null
$files = @("main.go", "go.mod", "go.sum")
foreach ($file in $files) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $source
}

function Assert-NativeSuccess {
    param([int]$Code, [string]$Step)
    if ($Code -ne 0) {
        throw "$Step failed (exit code $Code)."
    }
}

$variables = @("GOTOOLCHAIN", "GOWORK", "GOFLAGS", "GOOS", "GOARCH", "CGO_ENABLED", "GOBIN", "GOPROXY", "GOSUMDB", "GOPRIVATE", "GONOSUMDB", "GONOPROXY", "GOAMD64")
$previous = @{}
foreach ($name in $variables) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
}

Push-Location $source
try {
    $env:GOTOOLCHAIN = "go1.27.5"
    $env:GOWORK = "off"
    $env:GOFLAGS = ""
    $env:GOPROXY = "https://proxy.golang.org"
    $env:GOSUMDB = "sum.golang.org"
    $env:GOPRIVATE = ""
    $env:GONOSUMDB = ""
    $env:GONOPROXY = ""
    $env:GOAMD64 = "v1"
    $env:GOOS = go env GOHOSTOS
    Assert-NativeSuccess $LASTEXITCODE "Host OS detection"
    $env:GOARCH = go env GOHOSTARCH
    Assert-NativeSuccess $LASTEXITCODE "Host architecture detection"
    $env:CGO_ENABLED = "0"
    $env:GOBIN = Join-Path $OutputDirectory "tools"
    go install golang.org/x/vuln/cmd/govulncheck@v1.9.0
    Assert-NativeSuccess $LASTEXITCODE "Scanner installation"
    $scannerName = if ($env:GOOS -eq "windows") { "govulncheck.exe" } else { "govulncheck" }
    $scanner = Join-Path $env:GOBIN $scannerName
    $env:GOOS = $Target
    $env:GOARCH = "amd64"
    $name = if ($Target -eq "windows") { "caddy.exe" } else { "caddy" }
    $binary = Join-Path $OutputDirectory $name
    go mod download
    Assert-NativeSuccess $LASTEXITCODE "Module download"
    go mod verify
    Assert-NativeSuccess $LASTEXITCODE "Module verification"
    $packages = @(go list -mod=readonly -tags "nobadger,nomysql,nopgx" -deps .)
    Assert-NativeSuccess $LASTEXITCODE "Dependency enumeration"
    $packages | Set-Content -LiteralPath (Join-Path $OutputDirectory "compiled-packages.txt")
    if ($packages -match 'github\.com/go-jose/go-jose/v3|golang\.org/x/crypto/openpgp') {
        throw "An obsolete cryptography package remains in the dependency graph."
    }
    go build -mod=readonly -trimpath -tags "nobadger,nomysql,nopgx" -ldflags "-w -s" -o $binary .
    Assert-NativeSuccess $LASTEXITCODE "Caddy build"
    foreach ($file in $files) {
        $original = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $file) -Algorithm SHA256).Hash
        $actual = (Get-FileHash -LiteralPath (Join-Path $source $file) -Algorithm SHA256).Hash
        if ($actual -ne $original) { throw "Locked build input changed: $file" }
    }
    $info = @(go version -m $binary)
    Assert-NativeSuccess $LASTEXITCODE "Build metadata verification"
    $info | Set-Content -LiteralPath (Join-Path $OutputDirectory "build-info.txt")
    if ($info[0] -notmatch ': go1\.27\.5$' -or
        -not ($info -match 'dep\s+github\.com/caddyserver/caddy/v2\s+v2\.11\.9\s') -or
        -not ($info -match "GOOS=$Target$") -or
        -not ($info -match 'GOARCH=amd64$')) {
        throw "Unexpected Caddy build metadata."
    }
    & $scanner -version
    Assert-NativeSuccess $LASTEXITCODE "Scanner version"
    & $scanner -mode=binary $binary | Tee-Object -FilePath (Join-Path $OutputDirectory "govulncheck.txt")
    Assert-NativeSuccess $LASTEXITCODE "Binary vulnerability scan"
    $hash = (Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash
    [System.IO.File]::WriteAllText((Join-Path $OutputDirectory "sha256.txt"), "$hash`n", [System.Text.Encoding]::ASCII)
    "Verified candidate: $binary"
    "SHA256: $hash"
} finally {
    Pop-Location
    foreach ($name in $variables) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], "Process")
    }
}
