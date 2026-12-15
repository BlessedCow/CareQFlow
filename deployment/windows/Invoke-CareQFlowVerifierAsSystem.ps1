[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this diagnostic from Administrator PowerShell.'
}
if (-not [Environment]::Is64BitProcess) {
    throw 'Run this diagnostic from native 64-bit Windows PowerShell.'
}

$sourceFiles = @('ServiceSecurity.ps1', 'verify-runtime-security.ps1')
foreach ($file in $sourceFiles) {
    $source = Join-Path $PSScriptRoot $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "Missing updated verifier file: $source"
    }
    if ((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Unexpected reparse point: $source"
    }
}

$name = 'CareQFlow Verifier ' + [Guid]::NewGuid().ToString('N')
$directory = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) $name
$stdout = Join-Path $directory 'stdout.txt'
$stderr = Join-Path $directory 'stderr.txt'
$native = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$created = $false
$registered = $false
$result = 1
try {
    # Create a private staging directory atomically. Never execute user-writable scripts as SYSTEM.
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $administrators = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $acl.SetOwner($administrators)
    foreach ($sid in @($administrators, $system)) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    }
    if (Test-Path -LiteralPath $directory) { throw 'Unexpected diagnostic directory collision.' }
    [void][IO.Directory]::CreateDirectory($directory, $acl)
    $created = $true
    foreach ($file in $sourceFiles) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination (Join-Path $directory $file)
    }
    $worker = @'
$ErrorActionPreference = 'Stop'
if ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -ne 'S-1-5-18') {
    throw 'Diagnostic was not launched under SYSTEM.'
}
$exe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "__VERIFIER__"'
$p = Start-Process -FilePath $exe -ArgumentList $arguments -Wait -PassThru `
    -RedirectStandardOutput '__STDOUT__' -RedirectStandardError '__STDERR__'
exit $p.ExitCode
'@
    $worker = $worker.Replace('__VERIFIER__', (Join-Path $directory 'verify-runtime-security.ps1').Replace("'", "''"))
    $worker = $worker.Replace('__STDOUT__', $stdout.Replace("'", "''"))
    $worker = $worker.Replace('__STDERR__', $stderr.Replace("'", "''"))
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($worker))
    $action = New-ScheduledTaskAction -Execute $native `
        -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded"
    $taskPrincipal = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 5) `
        -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $name -TaskPath '\' -Action $action -Principal $taskPrincipal `
        -Settings $settings | Out-Null
    $registered = $true
    $previous = (Get-ScheduledTaskInfo -TaskName $name -TaskPath '\').LastRunTime
    Start-ScheduledTask -TaskName $name -TaskPath '\'
    $deadline = [DateTime]::UtcNow.AddMinutes(6)
    do {
        Start-Sleep -Seconds 2
        $info = Get-ScheduledTaskInfo -TaskName $name -TaskPath '\'
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\'
        if ($info.LastRunTime -gt $previous -and $task.State -notin @('Running','Queued')) {
            $result = $info.LastTaskResult
            break
        }
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Temporary verifier task timed out.' }
    } while ($true)
    if (-not (Test-Path -LiteralPath $stdout -PathType Leaf)) {
        throw "Verifier produced no report. Task result: $result"
    }
    Get-Content -LiteralPath $stdout
    if (Test-Path -LiteralPath $stderr -PathType Leaf) {
        Get-Content -LiteralPath $stderr
    }
    Write-Host "Temporary verifier task exit code: $result"
}
finally {
    if ($registered) {
        Stop-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false -ErrorAction Stop
    }
    if ($created) { Remove-Item -LiteralPath $directory -Recurse -Force -ErrorAction Stop }
}
exit $result
