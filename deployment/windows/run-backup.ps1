[CmdletBinding()]
param(
    [string]$InstallDirectory = "C:\Program Files\CareQueue",
    [string]$BackupDirectory = "C:\ProgramData\CareQueue\Backups",
    [string]$EnvironmentFile = "C:\ProgramData\CareQueue\Config\carequeue.env"
)

$ErrorActionPreference = "Stop"

# Scheduled execution must carry the task-specific SID, not just the shared Local Service SID.
# Elevated maintenance and the pre-upgrade backup remain supported.
. (Join-Path $PSScriptRoot 'ServiceSecurity.ps1')
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
$scheduledExecution = $identity.User.Value -eq 'S-1-5-19'
if ($scheduledExecution) {
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Scheduled backup token has administrative access; refusing to load production secrets.'
    }
    if (-not $principal.IsInRole((Get-CareQFlowBackupTaskSid))) {
        throw 'Backup task token is missing its dedicated task SID.'
    }
}
elseif ($identity.User.Value -ne 'S-1-5-18' -and
    -not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run the backup through Task Scheduler or an elevated maintenance session.'
}

$backendDirectory = Join-Path $InstallDirectory "backend"

$privatePythonExecutable = Join-Path `
    $InstallDirectory `
    "runtime\python\python.exe"

$legacyPythonExecutable = Join-Path `
    $backendDirectory `
    ".venv\Scripts\python.exe"

$backupScript = Join-Path `
    $backendDirectory `
    "scripts\create_encrypted_backup.py"

if (
    Test-Path `
        -LiteralPath $privatePythonExecutable `
        -PathType Leaf
) {
    $pythonExecutable = $privatePythonExecutable
}
elseif (
    Test-Path `
        -LiteralPath $legacyPythonExecutable `
        -PathType Leaf
) {
    $pythonExecutable = $legacyPythonExecutable
}
else {
    throw (
        "CareQFlow Python executable was not found at either: " +
        "$privatePythonExecutable or $legacyPythonExecutable"
    )
}

if (-not (Test-Path -LiteralPath $backupScript -PathType Leaf)) {
    throw "CareQFlow backup script was not found at: $backupScript"
}

if (-not (Test-Path -LiteralPath $EnvironmentFile -PathType Leaf)) {
    throw "CareQFlow environment file was not found at: $EnvironmentFile"
}

if (-not (Test-Path -LiteralPath $BackupDirectory -PathType Container)) {
    New-Item `
        -ItemType Directory `
        -Path $BackupDirectory `
        -Force | Out-Null
}

Get-Content -LiteralPath $EnvironmentFile | ForEach-Object {
    $line = $_.Trim()

    if (
        -not $line `
            -or $line.StartsWith("#") `
            -or -not $line.Contains("=")
    ) {
        return
    }

    $name, $value = $line.Split("=", 2)

    $name = $name.Trim()
    $value = $value.Trim()

    if (-not $name) {
        return
    }
    if ($name -cnotmatch '^AUTHSTATUS_[A-Z0-9_]+$') {
        throw "Unsupported variable in CareQFlow production environment."
    }

    [Environment]::SetEnvironmentVariable(
        $name,
        $value,
        [EnvironmentVariableTarget]::Process
    )
}

[Environment]::SetEnvironmentVariable(
    "AUTHSTATUS_BACKUP_DIRECTORY",
    $BackupDirectory,
    [EnvironmentVariableTarget]::Process
)

$backupArguments = @($backupScript, '--backup-directory', $BackupDirectory)
if ($scheduledExecution) {
    # This identity cannot read pending-recovery manifests under Restores.
    # Never prune backups without being able to check recovery protection.
    $backupArguments += '--skip-retention'
    # Keep verification scratch files inside the restricted backup directory.
    $env:TEMP = $BackupDirectory
    $env:TMP = $BackupDirectory
}

Push-Location $InstallDirectory

try {
    & $pythonExecutable @backupArguments

    if ($LASTEXITCODE -ne 0) {
        throw "CareQFlow backup creation failed with exit code $LASTEXITCODE."
    }
}
finally {
    Pop-Location
}