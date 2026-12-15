# Windows service account and filesystem policy for production deployments.
function Get-CareQFlowServiceSid {
    param([ValidateSet('CareQueueApi', 'CareQueueCaddy')][string]$Name)
    # Service SIDs are SHA-1 of the uppercase UTF-16LE service name, split into five DWORDs.
    $sha = [Security.Cryptography.SHA1]::Create()
    try { $digest = $sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($Name.ToUpperInvariant())) }
    finally { $sha.Dispose() }
    $parts = @(for ($i = 0; $i -lt 20; $i += 4) { [BitConverter]::ToUInt32($digest, $i) })
    return [Security.Principal.SecurityIdentifier]::new('S-1-5-80-' + ($parts -join '-'))
}

function Get-CareQFlowBackupTaskSid {
    param([string]$TaskName = 'CareQFlow Encrypted Backup')
    # Task Scheduler derives the SID from the full task path, including its folder.
    $output = @(& (Join-Path $env:SystemRoot 'System32\schtasks.exe') /showsid /tn ('\' + $TaskName))
    if ($LASTEXITCODE -ne 0) { throw 'Unable to determine the CareQFlow backup task SID.' }
    $matches = [regex]::Matches(($output -join "`n"), '\bS-1-5-87(?:-[0-9]+){5}\b')
    if ($matches.Count -ne 1) { throw 'Unexpected CareQFlow backup task SID output.' }
    return [Security.Principal.SecurityIdentifier]::new($matches[0].Value)
}

function Assert-CareQFlowHostSecurity {
    # Read-only host prerequisite. Never repair or edit Windows group membership.
    # SERVICE and ALL SERVICES can affect virtual service accounts as well as the backup identity.
    $unsafeSids = @('S-1-5-19', 'S-1-5-20', 'S-1-5-6', 'S-1-5-80-0') + @(
        (Get-CareQFlowServiceSid -Name 'CareQueueApi').Value
        (Get-CareQFlowServiceSid -Name 'CareQueueCaddy').Value
        (Get-CareQFlowBackupTaskSid).Value
    )
    try {
        Initialize-CareQFlowSecurityNative
        $groupSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
        $groupName = $groupSid.Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]
        $members = @([CareQFlowSecurity.Native]::GetLocalGroupMemberSids($groupName))
    }
    catch {
        throw ('CareQFlow cannot verify the local Administrators group. ' + $_.Exception.Message)
    }
    $unexpected = @($members | Where-Object { $_ -in $unsafeSids })
    if ($unexpected.Count -gt 0) {
        $identities = @($unexpected | ForEach-Object {
            $sid = [Security.Principal.SecurityIdentifier]::new($_)
            try { "$($sid.Translate([Security.Principal.NTAccount]).Value) ($_)" }
            catch { $sid.Value }
        }) -join '; '
        throw ('CareQFlow host security prerequisite failed: service identities are members of ' +
            "local Administrators: $identities. Windows group memberships were not changed. " +
            'Use a host with non-administrative service identities or consult the host administrator. ' +
            'CareQFlow cannot enforce its runtime isolation on this configuration.')
    }
}

function Get-CareQFlowAccessSid {
    param([string]$Name)
    if ($Name -eq 'CareQFlowBackupTask') { return Get-CareQFlowBackupTaskSid }
    return Get-CareQFlowServiceSid -Name $Name
}

function Assert-CareQFlowBackupPrincipalProperties {
    param([Parameter(Mandatory = $true)]$Principal)

    $user = [string]$Principal.UserId
    if ($user -ne 'S-1-5-19') {
        $user = ([Security.Principal.NTAccount]::new($user)).Translate([Security.Principal.SecurityIdentifier]).Value
    }
    if ($user -ne 'S-1-5-19') {
        throw "CareQFlow backup task must run as Local Service (actual SID: $user)."
    }
    # ServiceAccount is a CIM logon type, not an exported task XML LogonType value.
    if ([string]$Principal.LogonType -ne 'ServiceAccount') {
        throw "CareQFlow backup task logon type must be ServiceAccount (actual: $($Principal.LogonType))."
    }
    if ([string]$Principal.RunLevel -ne 'Limited') {
        throw "CareQFlow backup task run level must be Limited (actual: $($Principal.RunLevel))."
    }
    if ([string]$Principal.ProcessTokenSidType -ne 'Unrestricted') {
        throw "CareQFlow backup task SID type must be Unrestricted (actual: $($Principal.ProcessTokenSidType))."
    }
    $privileges = @($Principal.RequiredPrivilege | Where-Object { $null -ne $_ })
    if ($privileges.Count -ne 1 -or $privileges[0] -ne 'SeChangeNotifyPrivilege') {
        throw "CareQFlow backup task has unexpected required privileges: $($privileges -join ', ')."
    }
}

function Assert-CareQFlowBackupTaskPrincipal {
    param([string]$TaskName = 'CareQFlow Encrypted Backup')
    $task = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction Stop
    if ($task.State -eq 'Disabled') { throw "CareQFlow task is disabled: $TaskName" }
    # The registered task is authoritative. The CIM provider and exported XML
    # can omit/normalize service-account logon and run-level properties.
    $scheduler = New-Object -ComObject 'Schedule.Service'
    $scheduler.Connect()
    $registered = $scheduler.GetFolder('\').GetTask($TaskName)
    $principal = $registered.Definition.Principal
    [xml]$definition = $registered.Xml
    $nodes = @($definition.SelectNodes("/*[local-name()='Task']/*[local-name()='Principals']/*[local-name()='Principal']"))
    if ($nodes.Count -ne 1) { throw 'Expected exactly one registered task principal.' }
    $node = $nodes[0]
    $sidType = $node.SelectSingleNode("*[local-name()='ProcessTokenSidType']")
    $privilegeNodes = @($node.SelectNodes("*[local-name()='RequiredPrivileges']/*[local-name()='Privilege']"))
    $privileges = @($privilegeNodes | ForEach-Object { $_.InnerText })
    $normalized = [pscustomobject]@{
        UserId = [string]$principal.UserId
        LogonType = if ([int]$principal.LogonType -eq 5) { 'ServiceAccount' } else { [string]$principal.LogonType }
        RunLevel = if ([int]$principal.RunLevel -eq 0) { 'Limited' } else { [string]$principal.RunLevel }
        ProcessTokenSidType = if ($null -ne $sidType) { $sidType.InnerText } else { 'Missing' }
        RequiredPrivilege = $privileges
    }
    Assert-CareQFlowBackupPrincipalProperties -Principal $normalized
}

function Wait-CareQFlowTaskExecution {
    param([string]$TaskName, [datetime]$PreviousRun, [int]$TimeoutSeconds = 600)
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $info = Get-ScheduledTaskInfo -TaskName $TaskName -TaskPath '\' -ErrorAction Stop
        $task = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction Stop
        if ($info.LastRunTime -gt $PreviousRun -and $task.State -notin @('Running', 'Queued')) {
            if ($info.LastTaskResult -ne 0) {
                throw ('Task {0} failed with result 0x{1:X8}.' -f $TaskName, $info.LastTaskResult)
            }
            return
        }
        Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Task did not complete within $TimeoutSeconds seconds: $TaskName"
}

function Suspend-CareQFlowBackupTasks {
    foreach ($taskName in @('CareQFlow Encrypted Backup', 'CareQueue Encrypted Backup')) {
        $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
        if (-not $task) { continue }
        if ($task.State -ne 'Disabled') {
            Disable-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction Stop | Out-Null
        }
        # Disabled does not mean that an already-running instance has exited.
        $scheduler = New-Object -ComObject 'Schedule.Service'
        $scheduler.Connect()
        $registered = $scheduler.GetFolder('\').GetTask($taskName)
        $deadline = [DateTime]::UtcNow.AddMinutes(5)
        while ($registered.GetInstances(0).Count -gt 0) {
            if ([DateTime]::UtcNow -ge $deadline) { throw "Backup task did not finish: $taskName" }
            Start-Sleep -Seconds 2
        }
    }
}

function Assert-CareQFlowBackupTaskExecution {
    param([string]$DataDirectory)
    $taskName = 'CareQFlow Encrypted Backup'
    try {
        Assert-CareQFlowBackupTaskPrincipal
        $backupDirectory = Join-Path $DataDirectory 'Backups'
        $before = @(Get-ChildItem -LiteralPath $backupDirectory -Filter '*.db.enc' -File | ForEach-Object Name)
        $previous = (Get-ScheduledTaskInfo -TaskName $taskName -TaskPath '\' -ErrorAction Stop).LastRunTime
        Start-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction Stop
        Wait-CareQFlowTaskExecution -TaskName $taskName -PreviousRun $previous
        $new = @(Get-ChildItem -LiteralPath $backupDirectory -Filter '*.db.enc' -File | Where-Object {
            $_.Name -notin $before -and $_.Length -gt 0
        })
        if ($new.Count -eq 0) { throw 'Scheduled backup reported success but created no new encrypted backup.' }
        Write-Host 'Scheduled backup executed successfully under its restricted task identity.'
    }
    catch {
        # An unverified task must not remain scheduled after failed acceptance.
        Disable-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue | Out-Null
        throw
    }
}

function Initialize-CareQFlowSecurityNative {
    if ('CareQFlowSecurity.Native' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.Security.Principal;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace CareQFlowSecurity {
    public static class Native {
        [StructLayout(LayoutKind.Sequential)]
        private struct FileInfo {
            public uint Attributes;
            public System.Runtime.InteropServices.ComTypes.FILETIME Creation, Access, Write;
            public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct Mapping { public uint Read, Write, Execute, All; }
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        private static extern SafeFileHandle CreateFile(string path, uint access, uint share,
            IntPtr security, uint disposition, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError=true)]
        private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInfo info);
        [DllImport("kernel32.dll", SetLastError=true)]
        private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", SetLastError=true)]
        private static extern bool CloseHandle(IntPtr handle);
        [DllImport("advapi32.dll", SetLastError=true)]
        private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [StructLayout(LayoutKind.Sequential)]
        private struct Luid { public uint LowPart; public int HighPart; }
        [StructLayout(LayoutKind.Sequential)]
        private struct TokenPrivileges {
            public uint Count;
            public Luid Luid;
            public uint Attributes;
        }
        [DllImport("kernel32.dll")]
        private static extern IntPtr GetCurrentProcess();
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
        private static extern bool LookupPrivilegeValueW(string system, string name, out Luid luid);
        [DllImport("advapi32.dll", SetLastError=true)]
        private static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll,
            ref TokenPrivileges state, uint length, out TokenPrivileges previous, out uint returned);
        [DllImport("advapi32.dll", EntryPoint="AdjustTokenPrivileges", SetLastError=true)]
        private static extern bool RestoreTokenPrivileges(IntPtr token, bool disableAll,
            ref TokenPrivileges state, uint length, IntPtr previous, IntPtr returned);
        [DllImport("advapi32.dll", SetLastError=true)]
        private static extern bool DuplicateToken(IntPtr token, int level, out IntPtr duplicate);
        [DllImport("advapi32.dll", SetLastError=true)]
        private static extern bool AccessCheck(byte[] descriptor, IntPtr token, uint requested,
            ref Mapping mapping, IntPtr privileges, ref uint size, out uint granted, out bool allowed);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
        private static extern IntPtr OpenSCManagerW(string machine, string database, uint access);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
        private static extern IntPtr OpenServiceW(IntPtr manager, string name, uint access);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool ChangeServiceConfigW(IntPtr service, uint serviceType,
            uint startType, uint errorControl, string binaryPath, string loadOrderGroup,
            IntPtr tagId, string dependencies, string account, IntPtr password, string displayName);
        [DllImport("advapi32.dll", SetLastError=true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CloseServiceHandle(IntPtr handle);
        [DllImport("netapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
        private static extern uint NetLocalGroupGetMembers(string server, string group, uint level,
            out IntPtr buffer, uint preferredLength, out uint entriesRead, out uint totalEntries,
            ref UIntPtr resumeHandle);
        [DllImport("netapi32.dll", ExactSpelling=true)]
        private static extern uint NetApiBufferFree(IntPtr buffer);
        public static string[] GetLocalGroupMemberSids(string group) {
            const uint ERROR_MORE_DATA = 234;
            var sids = new List<string>();
            UIntPtr resume = UIntPtr.Zero;
            uint status;
            do {
                IntPtr buffer = IntPtr.Zero;
                uint entries, total;
                UIntPtr previous = resume;
                try {
                    status = NetLocalGroupGetMembers(null, group, 0, out buffer, 0xFFFFFFFF,
                        out entries, out total, ref resume);
                    if (status != 0 && status != ERROR_MORE_DATA)
                        throw new Win32Exception((int)status);
                    if (entries > 0 && buffer == IntPtr.Zero)
                        throw new InvalidOperationException("Missing local group member buffer.");
                    for (uint i = 0; i < entries; i++) {
                        IntPtr sid = Marshal.ReadIntPtr(buffer, checked((int)i * IntPtr.Size));
                        if (sid == IntPtr.Zero)
                            throw new InvalidOperationException("Missing local group member SID.");
                        sids.Add(new SecurityIdentifier(sid).Value);
                    }
                    if (status == ERROR_MORE_DATA && (entries == 0 || resume.Equals(previous)))
                        throw new InvalidOperationException("Local group enumeration did not advance.");
                } finally {
                    if (buffer != IntPtr.Zero) NetApiBufferFree(buffer);
                }
            } while (status == ERROR_MORE_DATA);
            return sids.ToArray();
        }
        private static void Fail() { throw new Win32Exception(Marshal.GetLastWin32Error()); }
        public static void ConfigureVirtualServiceAccount(string name) {
            if (name != "CareQueueApi" && name != "CareQueueCaddy")
                throw new ArgumentException("Unsupported CareQFlow service name.", "name");
            const uint SC_MANAGER_CONNECT = 0x0001;
            const uint SERVICE_CHANGE_CONFIG = 0x0002;
            const uint SERVICE_NO_CHANGE = 0xFFFFFFFF;
            IntPtr manager = IntPtr.Zero, service = IntPtr.Zero;
            try {
                manager = OpenSCManagerW(null, null, SC_MANAGER_CONNECT);
                if (manager == IntPtr.Zero) Fail();
                service = OpenServiceW(manager, name, SERVICE_CHANGE_CONFIG);
                if (service == IntPtr.Zero) Fail();
                // Virtual accounts require a NULL password pointer, not an empty string.
                if (!ChangeServiceConfigW(service, SERVICE_NO_CHANGE, SERVICE_NO_CHANGE,
                    SERVICE_NO_CHANGE, null, null, IntPtr.Zero, null,
                    @"NT SERVICE\" + name, IntPtr.Zero, null)) Fail();
            } finally {
                if (service != IntPtr.Zero) CloseServiceHandle(service);
                if (manager != IntPtr.Zero) CloseServiceHandle(manager);
            }
        }
        public static bool IsSingleLink(string path) {
            using (SafeFileHandle handle = CreateFile(path, 0, 7, IntPtr.Zero, 3, 0x00200000, IntPtr.Zero)) {
                if (handle.IsInvalid) Fail();
                FileInfo info;
                if (!GetFileInformationByHandle(handle, out info)) Fail();
                return info.Links == 1 && (info.Attributes & 0x400) == 0;
            }
        }
        private static Win32Exception InspectionError(string operation, int error) {
            return new Win32Exception(error, operation + ": " + new Win32Exception(error).Message
                + " (Win32 " + error + ").");
        }
        private static IntPtr OpenInspectionToken(uint pid) {
            IntPtr process = OpenProcess(0x1000, false, pid);
            if (process == IntPtr.Zero) throw InspectionError("OpenProcess", Marshal.GetLastWin32Error());
            try {
                IntPtr token;
                // TOKEN_QUERY | TOKEN_DUPLICATE; never request token modification rights.
                if (!OpenProcessToken(process, 0x000A, out token))
                    throw InspectionError("OpenProcessToken", Marshal.GetLastWin32Error());
                return token;
            } finally { CloseHandle(process); }
        }
        private static IntPtr OpenInspectionTokenWithFallback(uint pid) {
            try { return OpenInspectionToken(pid); }
            catch (Win32Exception error) {
                if (error.NativeErrorCode != 5) throw;
            }
            // Only the verifier's own token is adjusted, temporarily, to inspect a
            // different account's process. No service privilege or policy is modified.
            IntPtr caller = IntPtr.Zero, target = IntPtr.Zero;
            TokenPrivileges previous = new TokenPrivileges();
            bool restore = false;
            try {
                if (!OpenProcessToken(GetCurrentProcess(), 0x0028, out caller))
                    throw InspectionError("Open verifier token", Marshal.GetLastWin32Error());
                Luid luid;
                if (!LookupPrivilegeValueW(null, "SeDebugPrivilege", out luid))
                    throw InspectionError("Lookup SeDebugPrivilege", Marshal.GetLastWin32Error());
                TokenPrivileges enable = new TokenPrivileges { Count=1, Luid=luid, Attributes=2 };
                uint length;
                bool adjusted = AdjustTokenPrivileges(caller, false, ref enable,
                    (uint)Marshal.SizeOf(typeof(TokenPrivileges)), out previous, out length);
                int status = Marshal.GetLastWin32Error();
                restore = adjusted && previous.Count != 0;
                if (!adjusted || status != 0) throw InspectionError("Enable verifier SeDebugPrivilege", status);
                target = OpenInspectionToken(pid);
                if (restore) {
                    if (!RestoreTokenPrivileges(caller, false, ref previous, 0, IntPtr.Zero, IntPtr.Zero))
                        throw InspectionError("Restore verifier privileges", Marshal.GetLastWin32Error());
                    restore = false;
                }
                IntPtr result = target;
                target = IntPtr.Zero;
                return result;
            } finally {
                if (target != IntPtr.Zero) CloseHandle(target);
                if (caller != IntPtr.Zero) {
                    try {
                        if (restore && !RestoreTokenPrivileges(caller, false, ref previous, 0,
                            IntPtr.Zero, IntPtr.Zero))
                            throw InspectionError("Restore verifier privileges", Marshal.GetLastWin32Error());
                    } finally { CloseHandle(caller); }
                }
            }
        }
        public static bool CanAccess(uint pid, byte[] descriptor, uint requested) {
            IntPtr token = IntPtr.Zero, duplicate = IntPtr.Zero, buffer = IntPtr.Zero;
            try {
                token = OpenInspectionTokenWithFallback(pid);
                if (!DuplicateToken(token, 2, out duplicate))
                    throw InspectionError("DuplicateToken", Marshal.GetLastWin32Error());
                Mapping mapping = new Mapping { Read=0x120089, Write=0x120116, Execute=0x1200A0, All=0x1F01FF };
                uint size=1024, granted; bool allowed;
                buffer = Marshal.AllocHGlobal((int)size);
                if (!AccessCheck(descriptor, duplicate, requested, ref mapping, buffer, ref size, out granted, out allowed)) {
                    int error = Marshal.GetLastWin32Error();
                    if (error != 122) throw InspectionError("AccessCheck", error);
                    buffer = Marshal.ReAllocHGlobal(buffer, new IntPtr(checked((int)size)));
                    if (!AccessCheck(descriptor, duplicate, requested, ref mapping, buffer, ref size, out granted, out allowed))
                        throw InspectionError("AccessCheck", Marshal.GetLastWin32Error());
                }
                return allowed;
            } finally {
                if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer);
                if (duplicate != IntPtr.Zero) CloseHandle(duplicate);
                if (token != IntPtr.Zero) CloseHandle(token);
            }
        }
    }
}
'@
}

function Assert-CareQFlowSafeDirectoryPath {
    param([Parameter(Mandatory)][string]$Path)
    $fullPath = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($fullPath -eq [IO.Path]::GetPathRoot($fullPath).TrimEnd('\')) {
        throw "A CareQFlow directory cannot be a drive or share root."
    }
    $candidate = [IO.DirectoryInfo]::new($fullPath)
    while ($null -ne $candidate) {
        if ($candidate.Exists -and ($candidate.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Unsupported reparse point: $($candidate.FullName)"
        }
        $candidate = $candidate.Parent
    }
}

function Assert-CareQFlowDeploymentRoots {
    param([string]$InstallDirectory, [string]$DataDirectory)
    Assert-CareQFlowSafeDirectoryPath -Path $InstallDirectory
    Assert-CareQFlowSafeDirectoryPath -Path $DataDirectory
    $app = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\') + '\'
    $data = [IO.Path]::GetFullPath($DataDirectory).TrimEnd('\') + '\'
    if ($app.StartsWith($data, [StringComparison]::OrdinalIgnoreCase) -or
        $data.StartsWith($app, [StringComparison]::OrdinalIgnoreCase)) {
        throw "CareQFlow application and runtime directories must be separate."
    }
}

function Assert-CareQFlowRegularTree {
    param([Parameter(Mandatory)][string]$Path)
    Assert-CareQFlowSafeDirectoryPath -Path $Path
    Initialize-CareQFlowSecurityNative
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if (-not $item.PSIsContainer) { throw "Expected a directory: $Path" }
    $ancestor = $item
    while ($null -ne $ancestor) {
        if ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Unsupported reparse point: $($ancestor.FullName)"
        }
        $ancestor = $ancestor.Parent
    }
    $pending = [Collections.Generic.Stack[string]]::new()
    $pending.Push($item.FullName)
    while ($pending.Count -gt 0) {
        foreach ($child in (Get-ChildItem -LiteralPath ($pending.Pop()) -Force -ErrorAction Stop)) {
            if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Unsupported reparse point: $($child.FullName)"
            }
            if ($child.PSIsContainer) { $pending.Push($child.FullName) }
            elseif (-not [CareQFlowSecurity.Native]::IsSingleLink($child.FullName)) {
                throw "Unsupported multiply linked file: $($child.FullName)"
            }
        }
    }
}

function Set-CareQFlowDirectoryPolicy {
    param(
        [Parameter(Mandatory)][string]$Path,
        [string[]]$Readers = @(),
        [string[]]$Writers = @(),
        [switch]$TraverseOnly
    )
    Assert-CareQFlowRegularTree -Path $Path
    $administrators = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    $serviceInheritance = $inherit
    if ($TraverseOnly) { $serviceInheritance = [Security.AccessControl.InheritanceFlags]::None }
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($administrators)
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($identity in @($administrators, $system)) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $identity, 'FullControl', $inherit, 'None', 'Allow'))
    }
    foreach ($name in $Readers) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            (Get-CareQFlowAccessSid -Name $name), 'ReadAndExecute', $serviceInheritance, 'None', 'Allow'))
    }
    foreach ($name in $Writers) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            (Get-CareQFlowAccessSid -Name $name), 'Modify', $inherit, 'None', 'Allow'))
    }
    Set-Acl -LiteralPath $Path -AclObject $acl -ErrorAction Stop
    if (@(Get-ChildItem -LiteralPath $Path -Force).Count -gt 0) {
        $children = Join-Path $Path '*'
        & icacls.exe $children /setowner '*S-1-5-32-544' /T /L | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Unable to set ownership: $Path" }
        & icacls.exe $children /reset /T /L | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Unable to reset descendant ACLs: $Path" }
    }
}

function Set-CareQFlowServiceFilesystemPolicy {
    param([string]$InstallDirectory, [string]$DataDirectory)
    Assert-CareQFlowDeploymentRoots -InstallDirectory $InstallDirectory -DataDirectory $DataDirectory
    $api = 'CareQueueApi'
    $proxy = 'CareQueueCaddy'
    $backup = 'CareQFlowBackupTask'
    $names = @($api, $proxy, $backup)
    foreach ($name in @($api, $proxy)) {
        $service = Get-Service -Name $name -ErrorAction SilentlyContinue
        if ($service -and $service.Status -ne 'Stopped') {
            throw "Stop $name before migrating CareQFlow permissions."
        }
    }
    # Check both trees before applying any recursive ACL changes.
    Assert-CareQFlowRegularTree -Path $InstallDirectory
    Assert-CareQFlowRegularTree -Path $DataDirectory
    Set-CareQFlowDirectoryPolicy -Path $InstallDirectory -Readers $names
    Set-CareQFlowDirectoryPolicy -Path $DataDirectory -Readers $names -TraverseOnly
    foreach ($relative in @('Config', 'Data', 'Backups', 'Restores', 'Caddy', 'Logs', 'Recovery',
            'Logs\Api', 'Logs\Caddy', 'Logs\Installer', 'Caddy\Data', 'Caddy\Config')) {
        New-Item -ItemType Directory -Path (Join-Path $DataDirectory $relative) -Force | Out-Null
    }
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Config') -Readers @($api, $backup)
    foreach ($relative in @('Data', 'Backups')) {
        Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory $relative) -Writers @($api, $backup)
    }
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Restores') -Writers @($api)
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Caddy') -Writers @($proxy)
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Logs') -Readers $names -TraverseOnly
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Logs\Api') -Writers @($api)
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Logs\Caddy') -Writers @($proxy)
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Logs\Installer')
    Set-CareQFlowDirectoryPolicy -Path (Join-Path $DataDirectory 'Recovery')
}

function Set-CareQFlowVirtualServiceAccount {
    param([ValidateSet('CareQueueApi', 'CareQueueCaddy')][string]$Name)
    $service = Get-Service -Name $Name -ErrorAction Stop
    if ($service.Status -ne 'Stopped') { throw "Service must be stopped: $Name" }
    $account = "NT SERVICE\$Name"
    $actualSid = ([Security.Principal.NTAccount]::new($account)).Translate(
        [Security.Principal.SecurityIdentifier])
    if ($actualSid.Value -ne (Get-CareQFlowServiceSid -Name $Name).Value) {
        throw "Unexpected service SID: $Name"
    }
    # Use SCM directly so the virtual account receives a NULL password pointer.
    Initialize-CareQFlowSecurityNative
    try {
        [CareQFlowSecurity.Native]::ConfigureVirtualServiceAccount($Name)
    }
    catch {
        throw "Could not configure virtual service account ${Name}: $($_.Exception.GetBaseException().Message)"
    }
    & (Join-Path $env:SystemRoot 'System32\sc.exe') privs $Name SeChangeNotifyPrivilege | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not restrict service privileges: $Name" }
    $serviceDacl = 'D:(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWRC;;;AU)'
    & (Join-Path $env:SystemRoot 'System32\sc.exe') sdset $Name $serviceDacl | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not restrict service control permissions: $Name" }
    $configured = Get-CimInstance Win32_Service -Filter "Name='$Name'" -ErrorAction Stop
    if ($configured.StartName -ne $account) { throw "Service account verification failed: $Name" }
}

function Assert-CareQFlowPreparedServicePolicy {
    param([ValidateSet('CareQueueApi', 'CareQueueCaddy')][string]$Name,
        [string]$InstallDirectory, [string]$DataDirectory)
    $sid = (Get-CareQFlowServiceSid -Name $Name).Value
    $privatePath = if ($Name -eq 'CareQueueApi') { 'Data' } else { 'Caddy' }
    foreach ($path in @($InstallDirectory, (Join-Path $DataDirectory $privatePath))) {
        $acl = Get-Acl -LiteralPath $path -ErrorAction Stop
        $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
        if (-not $acl.AreAccessRulesProtected -or -not @($rules | Where-Object {
                    $_.IdentityReference.Value -eq $sid -and $_.AccessControlType -eq 'Allow'
                }).Count) {
            throw "Production filesystem policy has not been prepared for $Name. Run the production installer first."
        }
    }
}
