[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EmbeddedPythonArchive,
    [Parameter(Mandatory)][string]$BuildPythonExecutable,
    [Parameter(Mandatory)][string]$CaddyExecutablePath,
    [Parameter(Mandatory)][string]$CaddyExecutableSha256,
    [string]$Compiler = 'C:\Program Files\Inno Setup 7\ISCC.exe',
    [switch]$Launch
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$exe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
Push-Location $root
try {
    foreach ($path in @($EmbeddedPythonArchive, $BuildPythonExecutable, $CaddyExecutablePath, $Compiler)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required build file missing: $path" }
    }
    if ((Get-FileHash -LiteralPath $CaddyExecutablePath -Algorithm SHA256).Hash -ne $CaddyExecutableSha256) {
        throw 'Verified Caddy SHA256 does not match.'
    }
    $parseErrors = @(Get-ChildItem -LiteralPath (Split-Path -Parent $PSScriptRoot) -Filter '*.ps1' -File -Recurse | ForEach-Object {
        $tokens = $null
        $errors = $null
        $null = [System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$tokens, [ref]$errors)
        $errors
    })
    if ($parseErrors.Count -gt 0) {
        $parseErrors | Format-List | Out-Host
        throw 'Windows deployment PowerShell syntax validation failed.'
    }
    $env:PYTHONUTF8 = '1'
    # Exercise the real Windows Task Scheduler before spending time rebuilding.
    $probe = Join-Path $PSScriptRoot 'Test-BackupTaskRuntime.ps1'
    & $exe -NoProfile -ExecutionPolicy Bypass -File $probe
    if ($LASTEXITCODE -ne 0) { throw "Native backup task probe failed ($LASTEXITCODE); installer was not rebuilt." }
    & $exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-payload.ps1') `
        -EmbeddedPythonArchive $EmbeddedPythonArchive -BuildPythonExecutable $BuildPythonExecutable `
        -CaddyExecutablePath $CaddyExecutablePath -CaddyExecutableSha256 $CaddyExecutableSha256
    if ($LASTEXITCODE -ne 0) { throw "Payload build failed: $LASTEXITCODE" }
    & $Compiler (Join-Path $PSScriptRoot 'CareQueue.iss')
    if ($LASTEXITCODE -ne 0) { throw "Installer compilation failed: $LASTEXITCODE" }
    $metadata = Get-Content -LiteralPath (Join-Path $root 'build\windows\payload\payload.json') -Raw | ConvertFrom-Json
    $version = [string]$metadata.application.backend_version
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid built installer version.' }
    $installer = Join-Path $root "build\windows\installer\CareQFlow-Setup-$version.exe"
    if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) { throw "Compiled installer missing: $installer" }
    Get-FileHash -LiteralPath $installer -Algorithm SHA256
    if ($Launch) {
        $setup = Start-Process -FilePath $installer -Verb RunAs -Wait -PassThru
        if ($setup.ExitCode -ne 0) { throw "Setup exited with code $($setup.ExitCode). Review the installer log." }
    }
}
finally { Pop-Location }
