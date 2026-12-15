import shutil
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree

import pytest

ROOT = Path(__file__).resolve().parents[4]
WINDOWS = ROOT / "deployment/windows"


def read(name):
    return (WINDOWS / name).read_text(encoding="utf-8")


def test_service_accounts_configured_before_start():
    for name in ("api", "caddy"):
        script = read(f"install-{name}-service.ps1")
        assert (
            script.index("Assert-CareQFlowPreparedServicePolicy")
            < script.index("& $serviceExecutable install")
            < script.index("Set-CareQFlowVirtualServiceAccount")
            < script.index("& $serviceExecutable start")
        )
    policy = read("ServiceSecurity.ps1")
    assert '"NT SERVICE\\$Name"' in policy
    assert "SeChangeNotifyPrivilege" in policy
    assert "sdset $Name $serviceDacl" in policy


def test_private_directories_and_application_policy():
    policy = read("ServiceSecurity.ps1")
    assert "SetAccessRuleProtection($true, $false)" in policy
    assert "-Path $InstallDirectory -Readers $names" in policy
    assert "-Path $DataDirectory -Readers $names -TraverseOnly" in policy
    assert "'Config') -Readers @($api, $backup)" in policy
    assert "@('Data', 'Backups')" in policy
    assert "-Writers @($api)" in policy
    assert "'Caddy') -Writers @($proxy)" in policy
    assert "'Recovery')" in policy
    assert "IsSingleLink" in policy
    assert "ReparsePoint" in policy


def test_upgrade_migration_precedes_restart_and_refreshes_xml():
    script = read("install-production.ps1")
    migration = script.index("Set-CareQFlowServiceFilesystemPolicy -InstallDirectory")
    assert script.index("$securityMigrationStarted = $true") < migration
    assert script.index("Suspend-CareQFlowBackupTasks") < migration
    assert migration < script.index(
        'Join-Path $installedDeploymentDirectory "windows\\$name.xml"'
    )
    assert migration < script.index("Set-CareQFlowVirtualServiceAccount -Name $name")
    assert migration < script.index(
        "if (-not $DeferServiceActivation -and $apiServiceWasStoppedForUpgrade)",
        migration,
    )
    assert "-not $securityMigrationStarted" in script


def test_winsw_refresh_disabled_and_proxy_admin_off():
    for name in ("CareQueueApi", "CareQueueCaddy"):
        xml = ElementTree.fromstring(read(f"{name}.xml"))
        assert xml.findtext("autoRefresh") == "false"
    assert "admin off" in read("Caddyfile")
    assert "skip_install_trust" in read("Caddyfile")


def test_rollback_rejects_unhardened_payload():
    script = read("installer/invoke-install.ps1")
    assert (
        "Rollback to a release without Windows service isolation is not supported."
        in script
    )
    assert "Set-CareQFlowServiceFilesystemPolicy -InstallDirectory" in script


def test_runtime_verifier_and_package_contract():
    verifier = read("verify-runtime-security.ps1")
    assert "GetOwnerSid" in verifier
    assert "::CanAccess" in verifier
    assert "Get-FileHash" in verifier
    assert "Get-NetTCPConnection" in verifier
    assert "exit 1" in verifier
    for name in ("ServiceSecurity.ps1", "verify-runtime-security.ps1"):
        assert name in read("installer/build-payload.ps1")
        assert name in read("installer/validate-release-package.ps1")


def test_virtual_service_account_uses_null_password_not_empty_string():
    policy = read("ServiceSecurity.ps1")
    native = policy.split("public static void ConfigureVirtualServiceAccount", 1)[1]
    native = native.split("public static bool IsSingleLink", 1)[0]
    assert "IntPtr password" in policy
    assert ' @"NT SERVICE\\" + name, IntPtr.Zero, null)) Fail();' in native
    assert "SERVICE_CHANGE_CONFIG" in native
    assert "SERVICE_NO_CHANGE, SERVICE_NO_CHANGE" in native
    assert "CloseServiceHandle(service)" in native
    assert "CloseServiceHandle(manager)" in native
    assert 'name != "CareQueueApi" && name != "CareQueueCaddy"' in native
    configure = policy.split("function Set-CareQFlowVirtualServiceAccount", 1)[1]
    configure = configure.split("function Assert-CareQFlowPreparedServicePolicy", 1)[0]
    assert "password=" not in configure
    assert "Start-Process" not in configure
    assert configure.index("Get-CareQFlowServiceSid") < configure.index(
        "::ConfigureVirtualServiceAccount"
    )
    assert configure.index("::ConfigureVirtualServiceAccount") < configure.index(
        "privs $Name"
    )
    assert configure.index("privs $Name") < configure.index("$configured.StartName")


@pytest.mark.skipif(
    sys.platform != "win32",
    reason="Requires Windows PowerShell and native declarations.",
)
def test_native_security_helper_compiles_without_changing_services():
    powershell = shutil.which("powershell.exe")
    if powershell is None:
        pytest.skip("Windows PowerShell is required.")
    path = str(WINDOWS / "ServiceSecurity.ps1").replace("'", "''")
    script = (
        "$ErrorActionPreference = 'Stop'; "
        f". '{path}'; Initialize-CareQFlowSecurityNative; "
        "if (-not [CareQFlowSecurity.Native].GetMethod('ConfigureVirtualServiceAccount')) { "
        "throw 'Virtual account method missing.' }"
    )
    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-Command", script],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
