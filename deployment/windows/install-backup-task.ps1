[CmdletBinding()]
param(
    [string]$TaskName = "CareQFlow Encrypted Backup",
    [string]$InstallDirectory = "C:\Program Files\CareQueue",
    [string]$BackupDirectory = "C:\ProgramData\CareQueue\Backups",
    [string]$EnvironmentFile = "C:\ProgramData\CareQueue\Config\carequeue.env",
    [string]$RunAt = "02:00",
    [string]$ServiceAccount = "NT AUTHORITY\LOCAL SERVICE"
)

$ErrorActionPreference = "Stop"
$legacyTaskName = "CareQueue Encrypted Backup"
. (Join-Path $PSScriptRoot 'ServiceSecurity.ps1')
if ($TaskName -ne 'CareQFlow Encrypted Backup' -or $ServiceAccount -ne 'NT AUTHORITY\LOCAL SERVICE') {
    throw 'The hardened backup task requires the canonical task name and Local Service identity.'
}
Assert-CareQFlowHostSecurity
$taskSid = (Get-CareQFlowBackupTaskSid).Value
foreach ($path in @($InstallDirectory, $BackupDirectory, $EnvironmentFile)) {
    $rules = @((Get-Acl -LiteralPath $path -ErrorAction Stop).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
    if (-not @($rules | Where-Object { $_.IdentityReference.Value -eq $taskSid -and $_.AccessControlType -eq 'Allow' }).Count) {
        throw 'Backup task ACL is missing. Run the production installer first.'
    }
}

$runnerScript = Join-Path `
    $InstallDirectory `
    "deployment\windows\run-backup.ps1"

if (-not (Test-Path -LiteralPath $runnerScript -PathType Leaf)) {
    throw "CareQFlow backup runner was not found at: $runnerScript"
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

try {
    $scheduledTime = [DateTime]::ParseExact(
        $RunAt,
        "HH:mm",
        [Globalization.CultureInfo]::InvariantCulture
    )
}
catch {
    throw "RunAt must use 24-hour HH:mm format, such as 02:00."
}

$escapedRunnerScript = $runnerScript.Replace('"', '\"')
$escapedInstallDirectory = $InstallDirectory.Replace('"', '\"')
$escapedBackupDirectory = $BackupDirectory.Replace('"', '\"')
$escapedEnvironmentFile = $EnvironmentFile.Replace('"', '\"')

$argument = @(
    "-NoLogo"
    "-NoProfile"
    "-NonInteractive"
    "-ExecutionPolicy"
    "Bypass"
    "-File"
    "`"$escapedRunnerScript`""
    "-InstallDirectory"
    "`"$escapedInstallDirectory`""
    "-BackupDirectory"
    "`"$escapedBackupDirectory`""
    "-EnvironmentFile"
    "`"$escapedEnvironmentFile`""
) -join " "

$action = New-ScheduledTaskAction `
    -Execute (Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe") `
    -Argument $argument `
    -WorkingDirectory $InstallDirectory

$trigger = New-ScheduledTaskTrigger `
    -Daily `
    -At $scheduledTime

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2) `
    -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
    -UserId 'S-1-5-19' `
    -LogonType ServiceAccount `
    -RunLevel Limited `
    -ProcessTokenSidType Unrestricted `
    -RequiredPrivilege SeChangeNotifyPrivilege

$task = New-ScheduledTask `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Description "Creates an encrypted CareQFlow database backup."

Suspend-CareQFlowBackupTasks

$existingTask = Get-ScheduledTask `
    -TaskName $TaskName `
    -TaskPath '\' `
    -ErrorAction SilentlyContinue

if ($existingTask) {
    Unregister-ScheduledTask `
        -TaskName $TaskName `
        -TaskPath '\' `
        -Confirm:$false
}

if ($TaskName -ne $legacyTaskName) {
    $legacyTask = Get-ScheduledTask `
        -TaskName $legacyTaskName `
        -TaskPath '\' `
        -ErrorAction SilentlyContinue

    if ($legacyTask) {
        Write-Host (
            "Removing legacy CareQueue backup task before " +
            "installing the CareQFlow backup task."
        )

        Unregister-ScheduledTask `
            -TaskName $legacyTaskName `
            -TaskPath '\' `
            -Confirm:$false
    }
}

Register-ScheduledTask `
    -TaskName $TaskName `
    -TaskPath '\' `
    -InputObject $task `
    -Force `
    -ErrorAction Stop | Out-Null
try {
    Assert-CareQFlowBackupTaskPrincipal
}
catch {
    # Do not leave an unverified replacement task enabled.
    Disable-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction Stop | Out-Null
    throw
}

Write-Host "Scheduled task installed successfully."
Write-Host "Task name: $TaskName"
Write-Host "Daily run time: $RunAt"
Write-Host "Backup directory: $BackupDirectory"