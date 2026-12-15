import shutil
import subprocess
import sys
from pathlib import Path

import pytest

WINDOWS = Path(__file__).resolve().parents[4] / "deployment/windows"


def read(name):
    return (WINDOWS / name).read_text(encoding="utf-8")


def test_backup_task_uses_task_sid_not_shared_account_acl():
    policy = read("ServiceSecurity.ps1")
    assert "/showsid /tn" in policy
    assert "S-1-5-87" in policy
    assert "Get-CareQFlowAccessSid" in policy
    assert "-Readers @($api, $backup)" in policy
    assert "-Writers @($api, $backup)" in policy
    assert "'Restores') -Writers @($api)" in policy
    assert "'Caddy') -Writers @($proxy)" in policy
    assert (
        "S-1-5-19"
        not in policy[policy.index("function Set-CareQFlowDirectoryPolicy") :]
    )


def test_scheduled_task_requires_limited_principal():
    task = read("install-backup-task.ps1")
    assert "-UserId 'S-1-5-19'" in task
    assert "-RunLevel Limited" in task
    assert "-ProcessTokenSidType Unrestricted" in task
    assert "-RequiredPrivilege SeChangeNotifyPrivilege" in task
    assert "Get-Credential" not in task
    assert "-RunLevel Highest" not in task
    assert task.index("Backup task ACL is missing") < task.index(
        "Register-ScheduledTask"
    )
    assert task.index("Register-ScheduledTask") < task.index(
        "Assert-CareQFlowBackupTaskPrincipal"
    )


def test_runner_checks_token_before_reading_secrets():
    runner = read("run-backup.ps1")
    assert runner.index("IsInRole((Get-CareQFlowBackupTaskSid))") < runner.index(
        "Get-Content -LiteralPath $EnvironmentFile"
    )
    assert "S-1-5-18" in runner
    assert "WindowsBuiltInRole]::Administrator" in runner


def test_upgrade_and_rollback_do_not_reenable_old_system_task():
    production = read("install-production.ps1")
    rollback = read("installer/invoke-install.ps1")
    assert "Enable-ScheduledTask -TaskName $taskName" not in production
    # Only a preflight failure before application replacement may restore the old task.
    recovery = rollback.split('"Upgrade preflight failed during $preflightStage."', 1)[
        0
    ]
    assert recovery.count("Enable-ScheduledTask -TaskName $taskName") == 1
    assert "Enable-ScheduledTask -TaskName $taskName" not in rollback[len(recovery) :]
    assert "No application replacement has occurred" in recovery
    assert production.index(
        "Set-CareQFlowServiceFilesystemPolicy -InstallDirectory"
    ) < production.index("windows\\install-backup-task.ps1")
    assert "Rollback to a release without backup task isolation" in rollback
    assert "Assert-CareQFlowBackupTaskPrincipal" in read("verify-runtime-security.ps1")


def test_registered_task_principal_uses_scheduler_com_and_explicit_xml_policy():
    policy = read("ServiceSecurity.ps1")
    check = policy.split("function Assert-CareQFlowBackupPrincipalProperties", 1)[1]
    check = check.split("function Initialize-CareQFlowSecurityNative", 1)[0]
    assert "Export-ScheduledTask" not in check
    assert "$registered.Definition.Principal" in check
    assert "[int]$principal.LogonType -eq 5" in check
    assert "$registered.Xml" in check
    assert "local-name()='ProcessTokenSidType'" in check
    assert "local-name()='RequiredPrivileges'" in check
    assert "[string]$Principal.LogonType -ne 'ServiceAccount'" in check
    assert "[string]$Principal.RunLevel -ne 'Limited'" in check
    assert "[string]$Principal.ProcessTokenSidType -ne 'Unrestricted'" in check
    assert "$Principal.RequiredPrivilege" in check
    assert "$privileges.Count -ne 1" in check
    assert "$user -ne 'S-1-5-19'" in check
    assert "$task.State -eq 'Disabled'" in check
    installer = read("install-backup-task.ps1")
    assert installer.index("Assert-CareQFlowBackupTaskPrincipal") < installer.index(
        "Disable-ScheduledTask"
    )


@pytest.mark.skipif(
    sys.platform != "win32", reason="Requires Windows Task Scheduler CIM provider."
)
def test_native_backup_principal_policy_without_registering_task():
    powershell = shutil.which("powershell.exe")
    if not powershell:
        pytest.skip("Windows PowerShell is required.")
    path = str(WINDOWS / "ServiceSecurity.ps1").replace("'", "''")
    script = f"""
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. '{path}'
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount `
    -RunLevel Limited -ProcessTokenSidType Unrestricted -RequiredPrivilege SeChangeNotifyPrivilege
Assert-CareQFlowBackupPrincipalProperties -Principal $principal
$valid = @{{UserId='S-1-5-19'; LogonType='ServiceAccount'; RunLevel='Limited';
    ProcessTokenSidType='Unrestricted'; RequiredPrivilege=@('SeChangeNotifyPrivilege')}}
foreach ($case in @(
    @{{UserId='S-1-5-18'}}, @{{LogonType='Interactive'}}, @{{RunLevel='Highest'}},
    @{{ProcessTokenSidType='None'}}, @{{RequiredPrivilege=@()}},
    @{{RequiredPrivilege=@('SeChangeNotifyPrivilege','SeDebugPrivilege')}}
)) {{
    $invalid = $valid.Clone()
    foreach ($key in $case.Keys) {{ $invalid[$key] = $case[$key] }}
    $rejected = $false
    try {{ Assert-CareQFlowBackupPrincipalProperties -Principal ([pscustomobject]$invalid) }}
    catch {{ $rejected = $true }}
    if (-not $rejected) {{ throw 'Unsafe backup principal accepted.' }}
}}
"""
    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-Command", script],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
