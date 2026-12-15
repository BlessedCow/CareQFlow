[CmdletBinding()]
param(
    [string]$InstallDirectory = "C:\Program Files\CareQueue",
    [string]$DataDirectory = "C:\ProgramData\CareQueue"
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run the runtime security verifier from an elevated PowerShell session.'
}
. (Join-Path $PSScriptRoot 'ServiceSecurity.ps1')
Initialize-CareQFlowSecurityNative
$results = [Collections.Generic.List[bool]]::new()
function Test-Check {
    param([string]$CheckLabel, [scriptblock]$CheckBody)
    $passed = $false
    try {
        $checkOutput = @(& $CheckBody)
        if ($checkOutput.Count -ne 1 -or $checkOutput[0] -isnot [bool]) {
            throw 'Security check did not return exactly one Boolean result.'
        }
        $passed = $checkOutput[0]
    }
    catch {
        $cause = $_.Exception.GetBaseException()
        Write-Warning ("Unable to verify {0}: {1}: {2}" -f $CheckLabel, $cause.GetType().Name, $cause.Message)
    }
    $results.Add($passed)
    if ($passed) { Write-Host "PASS: $CheckLabel" }
    else { Write-Host "FAIL: $CheckLabel" }
}
function Get-ServiceProcessTree {
    param([string]$Name)
    $service = Get-CimInstance Win32_Service -Filter "Name='$Name'"
    if (-not $service -or $service.State -ne 'Running' -or $service.ProcessId -eq 0) { return }
    $all = @(Get-CimInstance Win32_Process)
    $pending = [Collections.Generic.Queue[uint32]]::new()
    $seen = [Collections.Generic.HashSet[uint32]]::new()
    $pending.Enqueue([uint32]$service.ProcessId)
    while ($pending.Count -gt 0) {
        $current = $pending.Dequeue()
        if (-not $seen.Add($current)) { continue }
        foreach ($process in @($all | Where-Object { $_.ProcessId -eq $current })) { $process }
        foreach ($child in @($all | Where-Object { $_.ParentProcessId -eq $current })) {
            $pending.Enqueue([uint32]$child.ProcessId)
        }
    }
}
function Test-ProcessIdentity {
    param([object[]]$Processes, [string]$ServiceName, [string]$Executable)
    if ($Processes.Count -eq 0 -or -not @($Processes | Where-Object { $_.ExecutablePath -eq $Executable }).Count) {
        return $false
    }
    $expected = (Get-CareQFlowServiceSid -Name $ServiceName).Value
    foreach ($process in $Processes) {
        $owner = Invoke-CimMethod -InputObject $process -MethodName GetOwnerSid
        if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $expected) { return $false }
    }
    return $true
}
function Test-PrivateRoot {
    param([string]$Path, [string[]]$ServiceNames = @())
    $acl = Get-Acl -LiteralPath $Path
    if (-not $acl.AreAccessRulesProtected -or
        $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne 'S-1-5-32-544') { return $false }
    $allowed = @('S-1-5-32-544', 'S-1-5-18') + @($ServiceNames | ForEach-Object {
        (Get-CareQFlowAccessSid -Name $_).Value
    })
    $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
    if (@($rules | Where-Object { $_.IdentityReference.Value -notin $allowed -or $_.AccessControlType -ne 'Allow' }).Count) {
        return $false
    }
    foreach ($sid in $allowed) {
        if (-not @($rules | Where-Object { $_.IdentityReference.Value -eq $sid }).Count) { return $false }
    }
    return $true
}
function Test-TokenAccess {
    param([object[]]$Processes, [string]$Path, [uint32[]]$Rights, [bool]$Allowed)
    if ($Processes.Count -eq 0) { return $false }
    $acl = Get-Acl -LiteralPath $Path -ErrorAction Stop
    $sidType = [Security.Principal.SecurityIdentifier]
    if ($null -eq $acl.GetOwner($sidType) -or $null -eq $acl.GetGroup($sidType)) {
        throw "Access check requires a security descriptor with an owner and primary group: $Path"
    }
    $descriptor = $acl.GetSecurityDescriptorBinaryForm()
    foreach ($process in $Processes) {
        foreach ($right in $Rights) {
            if ([CareQFlowSecurity.Native]::CanAccess([uint32]$process.ProcessId, $descriptor, $right) -ne $Allowed) {
                return $false
            }
        }
    }
    return $true
}
function Test-ServiceControlPolicy {
    param([string]$Name)
    $output = @(& (Join-Path $env:SystemRoot 'System32\sc.exe') sdshow $Name)
    if ($LASTEXITCODE -ne 0) { throw "Unable to read service control descriptor: $Name (exit $LASTEXITCODE)." }
    $descriptor = $output | ForEach-Object { $_.Trim() } |
        Where-Object { $_ -match '^(?:O:|G:|D:)' } | Select-Object -First 1
    if (-not $descriptor) { throw "Missing service control descriptor: $Name" }
    $security = [Security.AccessControl.RawSecurityDescriptor]::new($descriptor)
    if ($null -eq $security.DiscretionaryAcl) { return $false }
    # Change config, start/stop, pause, delete, change DACL/owner, or generic write/all are privileged.
    $unsafe = 0x500D0172
    foreach ($ace in $security.DiscretionaryAcl) {
        if ($ace.AceType -eq 'AccessAllowed' -and $ace.SecurityIdentifier.Value -notin @('S-1-5-18','S-1-5-32-544')) {
            if (($ace.AccessMask -band $unsafe) -ne 0) { return $false }
        }
    }
    return $true
}
Test-Check 'Host service identities are not directly assigned to local Administrators' {
    Assert-CareQFlowHostSecurity
    $true
}
$apiName = 'CareQueueApi'
$proxyName = 'CareQueueCaddy'
$api = @(Get-ServiceProcessTree -Name $apiName)
$proxy = @(Get-ServiceProcessTree -Name $proxyName)
$python = Join-Path $InstallDirectory 'runtime\python\python.exe'
$caddy = Join-Path $InstallDirectory 'vendor\caddy\caddy.exe'
$config = Join-Path $DataDirectory 'Config\carequeue.env'
$database = Join-Path $DataDirectory 'Data\auth_tracker.sqlcipher.db'
$caddyfile = Join-Path $InstallDirectory 'deployment\windows\Caddyfile'
$frontend = Join-Path $InstallDirectory 'frontend\dist\index.html'
$read = [uint32[]]@(1)
# Individual rights (rather than one combined mask) catch partial unauthorized access.
$write = [uint32[]]@(2, 4, 16, 65536, 262144, 524288)
$directoryWrite = [uint32[]]@(2, 4, 64, 65536, 262144, 524288)
foreach ($serviceName in @($apiName, $proxyName)) {
    Test-Check "$serviceName running and configured for automatic startup" {
        $service = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
        $service.State -eq 'Running' -and $service.StartMode -eq 'Auto'
    }
    Test-Check "$serviceName configured virtual account" {
        (Get-CimInstance Win32_Service -Filter "Name='$serviceName'").StartName -eq "NT SERVICE\$serviceName"
    }
    Test-Check "$serviceName required privileges restricted" {
        $required = @((Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$serviceName").RequiredPrivileges)
        $required.Count -eq 1 -and $required[0] -eq 'SeChangeNotifyPrivilege'
    }
    Test-Check "$serviceName service control restricted" { Test-ServiceControlPolicy -Name $serviceName }
}
Test-Check 'API process tree uses its own identity' { Test-ProcessIdentity $api $apiName $python }
Test-Check 'Caddy process tree uses its own identity' { Test-ProcessIdentity $proxy $proxyName $caddy }
Test-Check 'Application root ACL restricted' { Test-PrivateRoot $InstallDirectory @($apiName,$proxyName,'CareQFlowBackupTask') }
Test-Check 'Runtime root ACL restricted' { Test-PrivateRoot $DataDirectory @($apiName,$proxyName,'CareQFlowBackupTask') }
foreach ($relative in @('Config','Data','Backups')) {
    Test-Check "$relative root ACL restricted to API and backup task" { Test-PrivateRoot (Join-Path $DataDirectory $relative) @($apiName,'CareQFlowBackupTask') }
}
foreach ($relative in @('Restores','Logs\Api')) {
    Test-Check "$relative root ACL restricted to API" { Test-PrivateRoot (Join-Path $DataDirectory $relative) @($apiName) }
}
foreach ($relative in @('Caddy','Logs\Caddy')) {
    Test-Check "$relative root ACL restricted to Caddy" { Test-PrivateRoot (Join-Path $DataDirectory $relative) @($proxyName) }
}
foreach ($relative in @('Recovery','Logs\Installer')) {
    Test-Check "$relative root ACL restricted to administrators and SYSTEM" {
        Test-PrivateRoot (Join-Path $DataDirectory $relative)
    }
    Test-Check "Neither service can write $relative" {
        (Test-TokenAccess $api (Join-Path $DataDirectory $relative) $directoryWrite $false) -and
        (Test-TokenAccess $proxy (Join-Path $DataDirectory $relative) $directoryWrite $false)
    }
}
Test-Check 'API can read production configuration' { Test-TokenAccess $api $config $read $true }
Test-Check 'API cannot modify production configuration' { Test-TokenAccess $api $config $write $false }
Test-Check 'Caddy cannot read production configuration' { Test-TokenAccess $proxy $config $read $false }
Test-Check 'Caddy cannot modify production configuration' { Test-TokenAccess $proxy $config $write $false }
Test-Check 'API can read and write SQLCipher database' { Test-TokenAccess $api $database ([uint32[]]@(1,2)) $true }
Test-Check 'Caddy cannot read or write SQLCipher database' {
    (Test-TokenAccess $proxy $database $read $false) -and (Test-TokenAccess $proxy $database $write $false)
}
foreach ($relative in @('Data','Backups','Restores')) {
    Test-Check "API can create files in $relative" { Test-TokenAccess $api (Join-Path $DataDirectory $relative) ([uint32[]]@(2)) $true }
    Test-Check "Caddy cannot access $relative" {
        $path = Join-Path $DataDirectory $relative
        (Test-TokenAccess $proxy $path $read $false) -and (Test-TokenAccess $proxy $path $directoryWrite $false)
    }
}
$tlsKey = Join-Path $DataDirectory 'Caddy\Data\caddy\pki\authorities\local\root.key'
Test-Check 'Caddy can read TLS root private key' { Test-TokenAccess $proxy $tlsKey $read $true }
Test-Check 'API cannot read or modify TLS root private key' {
    (Test-TokenAccess $api $tlsKey $read $false) -and (Test-TokenAccess $api $tlsKey $write $false)
}
Test-Check 'API cannot access TLS directory' {
    $path = Join-Path $DataDirectory 'Caddy'
    (Test-TokenAccess $api $path $read $false) -and (Test-TokenAccess $api $path $directoryWrite $false)
}
Test-Check 'Caddy can read frontend' { Test-TokenAccess $proxy $frontend $read $true }
Test-Check 'Caddy cannot modify frontend' { Test-TokenAccess $proxy $frontend $write $false }
Test-Check 'Neither service can modify application root' {
    (Test-TokenAccess $api $InstallDirectory $directoryWrite $false) -and
    (Test-TokenAccess $proxy $InstallDirectory $directoryWrite $false)
}
foreach ($relative in @('backend\authstatus_api','runtime\python','Service','frontend\dist','deployment\windows','vendor\caddy')) {
    Test-Check "Neither service can modify $relative" {
        $path = Join-Path $InstallDirectory $relative
        (Test-TokenAccess $api $path $directoryWrite $false) -and (Test-TokenAccess $proxy $path $directoryWrite $false)
    }
}
Test-Check 'Caddy binary matches packaged SHA256' {
    $metadata = Get-Content -LiteralPath (Join-Path $InstallDirectory 'vendor\versions.json') -Raw | ConvertFrom-Json
    $expected = [string]$metadata.caddy.sha256
    $expected -match '^[0-9a-fA-F]{64}$' -and (Get-FileHash -LiteralPath $caddy -Algorithm SHA256).Hash -eq $expected
}
Test-Check 'Caddy administration disabled in configuration' {
    (Get-Content -LiteralPath $caddyfile -Raw) -match '(?m)^\s*admin off\s*$'
}
Test-Check 'No TCP Caddy administration listener on port 2019' {
    @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq 2019 }).Count -eq 0
}
Test-Check 'Backup task enabled with task-specific Local Service token and limited privileges' {
    Assert-CareQFlowBackupTaskPrincipal
    $true
}
Test-Check 'Scheduled backup has completed successfully' {
    $info = Get-ScheduledTaskInfo -TaskName 'CareQFlow Encrypted Backup' -TaskPath '\' -ErrorAction Stop
    $info.LastRunTime.Year -gt 2000 -and $info.LastTaskResult -eq 0
}
Test-Check 'Backup task SID is absent from TLS and installer recovery ACLs' {
    $sid = (Get-CareQFlowBackupTaskSid).Value
    foreach ($relative in @('Caddy','Recovery','Restores','Logs\Installer')) {
        $rules = @((Get-Acl -LiteralPath (Join-Path $DataDirectory $relative)).GetAccessRules(
            $true, $true, [Security.Principal.SecurityIdentifier]))
        if (@($rules | Where-Object { $_.IdentityReference.Value -eq $sid }).Count) { return $false }
    }
    $true
}
foreach ($endpoint in @('live','ready')) {
    Test-Check "Trusted HTTPS $endpoint health" {
        $state = Get-Content -LiteralPath (Join-Path $DataDirectory 'Config\install-state.json') -Raw | ConvertFrom-Json
        $origin = ([uri]$state.application_origin).AbsoluteUri.TrimEnd('/')
        if (-not $origin.StartsWith('https://', [StringComparison]::OrdinalIgnoreCase)) { return $false }
        $response = Invoke-WebRequest -Uri "$origin/api/health/$endpoint" -UseBasicParsing -TimeoutSec 15
        $response.StatusCode -eq 200 -and ($response.Content | ConvertFrom-Json).status -eq 'ok'
    }
}
$failures = @($results | Where-Object { -not $_ }).Count
Write-Host "`n$($results.Count) checks, $failures failures."
if ($failures -gt 0) { exit 1 }
exit 0
