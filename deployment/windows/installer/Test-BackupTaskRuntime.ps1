[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'ServiceSecurity.ps1')
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this Task Scheduler probe in an elevated PowerShell session.'
}
Assert-CareQFlowHostSecurity
# A unique, disposable task tests the real Scheduler provider and process token.
# It never reads CareQFlow files, keys, backups or patient records.
$name = 'CareQFlow Security Probe ' + [Guid]::NewGuid().ToString('N')
$sid = (Get-CareQFlowBackupTaskSid -TaskName $name).Value
$script = @'
$ErrorActionPreference = 'Stop'
try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    if ($id.User.Value -ne 'S-1-5-19') { exit 71 }
    $p = [Security.Principal.WindowsPrincipal]::new($id)
    if (-not $p.IsInRole([Security.Principal.SecurityIdentifier]::new('__TASK_SID__'))) { exit 72 }
    if ($p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 73 }
    $output = @(& (Join-Path $env:SystemRoot 'System32\schtasks.exe') /showsid /tn '\__TASK_NAME__')
    if ($LASTEXITCODE -ne 0 -or ($output -join ' ') -notmatch [regex]::Escape('__TASK_SID__')) { exit 74 }
    exit 0
} catch { exit 75 }
'@
$script = $script.Replace('__TASK_SID__', $sid).Replace('__TASK_NAME__', $name)
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
$exe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $exe -Argument "-NoProfile -NonInteractive -EncodedCommand $encoded"
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount `
    -RunLevel Limited -ProcessTokenSidType Unrestricted -RequiredPrivilege SeChangeNotifyPrivilege
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew
$task = New-ScheduledTask -Action $action -Principal $principal -Settings $settings
try {
    Register-ScheduledTask -TaskName $name -TaskPath '\' -InputObject $task -ErrorAction Stop | Out-Null
    Assert-CareQFlowBackupTaskPrincipal -TaskName $name
    $previous = (Get-ScheduledTaskInfo -TaskName $name -TaskPath '\').LastRunTime
    Start-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction Stop
    Wait-CareQFlowTaskExecution -TaskName $name -PreviousRun $previous -TimeoutSeconds 120
    Write-Host 'PASS: registered Local Service principal and actual task-specific SID verified.'
}
catch {
    $existing = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
    if ($existing) {
        $existing.Principal | Format-List UserId, LogonType, RunLevel, ProcessTokenSidType, RequiredPrivilege | Out-Host
        Get-ScheduledTaskInfo -TaskName $name -TaskPath '\' | Format-List LastRunTime, LastTaskResult | Out-Host
    }
    throw
}
finally {
    if (Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false -ErrorAction Stop
    }
}
