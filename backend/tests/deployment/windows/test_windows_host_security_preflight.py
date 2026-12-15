from pathlib import Path

ROOT = Path(__file__).resolve().parents[4] / "deployment/windows"


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def test_host_policy_is_read_only_and_checks_service_sids():
    policy = read("ServiceSecurity.ps1").split(
        "function Assert-CareQFlowHostSecurity", 1
    )[1]
    policy = policy.split("\nfunction ", 1)[0]
    for sid in ("S-1-5-19", "S-1-5-20", "S-1-5-6", "S-1-5-80-0", "S-1-5-32-544"):
        assert sid in policy
    assert "GetLocalGroupMemberSids" in policy
    assert "Get-LocalGroupMember" not in policy
    assert "Get-CareQFlowServiceSid" in policy
    assert "Get-CareQFlowBackupTaskSid" in policy
    assert "Remove-LocalGroupMember" not in policy
    assert "Add-LocalGroupMember" not in policy
    assert "throw" in policy


def test_installer_blocks_before_first_runtime_mutation_and_exempts_uninstall():
    wrapper = read("installer/invoke-install.ps1").split(
        "if (-not (Test-Administrator)) {", 1
    )[1]
    gate = wrapper.index("Assert-CareQFlowHostSecurity")
    assert wrapper.index("if ($Mode -ne 'Uninstall')") < gate
    assert (
        gate
        < wrapper.index("-File $probe")
        < wrapper.index("New-Item -ItemType Directory")
    )
    assert gate < wrapper.index("Set-CareQueueLocalHostname")
    assert gate < wrapper.index("Suspend-CareQFlowBackupTasks")
    assert (
        "exit $exitCodeInvalidInstallState"
        in wrapper[gate : wrapper.index("New-Item -ItemType Directory")]
    )


def test_direct_install_and_probe_have_same_gate():
    for name in (
        "install-production.ps1",
        "install-api-service.ps1",
        "install-caddy-service.ps1",
        "install-backup-task.ps1",
        "installer/Test-BackupTaskRuntime.ps1",
    ):
        assert "Assert-CareQFlowHostSecurity" in read(name)
    assert read("installer/Test-BackupTaskRuntime.ps1").index(
        "Assert-CareQFlowHostSecurity"
    ) < read("installer/Test-BackupTaskRuntime.ps1").index("Register-ScheduledTask")


def test_scheduled_backup_rejects_administrator_before_loading_secrets():
    runner = read("run-backup.ps1")
    assert runner.index(
        "Scheduled backup token has administrative access"
    ) < runner.index("Get-Content -LiteralPath $EnvironmentFile")
    assert "Assert-CareQFlowHostSecurity" in read("verify-runtime-security.ps1")


def test_native_group_enumeration_is_sid_based_and_fail_closed():
    source = read("ServiceSecurity.ps1")
    native = source.split("public static string[] GetLocalGroupMemberSids", 1)[1]
    native = native.split("private static void Fail", 1)[0]
    assert "NetLocalGroupGetMembers(null, group, 0" in native
    assert "new SecurityIdentifier(sid).Value" in native
    assert "status != 0 && status != ERROR_MORE_DATA" in native
    assert "while (status == ERROR_MORE_DATA)" in native
    assert "NetApiBufferFree(buffer)" in native
    assert "resume.Equals(previous)" in native


def test_inno_starts_native_powershell_and_wrapper_rejects_wrong_bitness():
    installer = read("installer/CareQueue.iss")
    assert "if not ExecWithNativeSysDir(\n    PowerShellPath," in installer
    wrapper = read("installer/invoke-install.ps1").split(
        "if (-not (Test-Administrator)) {", 1
    )[1]
    assert wrapper.index("[Environment]::Is64BitProcess") < wrapper.index(
        "Assert-CareQFlowHostSecurity"
    )
    assert "No operation log was created" in read("installer/invoke-install.ps1")
