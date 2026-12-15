from __future__ import annotations

import base64
import json
import shutil
import subprocess
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[4]
INSTALLER = PROJECT_ROOT / "deployment" / "windows" / "installer" / "invoke-install.ps1"
WIZARD = PROJECT_ROOT / "deployment" / "windows" / "installer" / "CareQueue.iss"
PRODUCTION = PROJECT_ROOT / "deployment" / "windows" / "install-production.ps1"


def _function(content: str, name: str) -> str:
    start = content.index(f"function {name} {{")
    end = content.find("\nfunction ", start + 1)
    return content[start:] if end == -1 else content[start:end]


def _run(script: str) -> subprocess.CompletedProcess[str]:
    powershell = shutil.which("powershell.exe") or shutil.which("pwsh")
    if powershell is None:
        pytest.skip("PowerShell is required for installer runtime validation.")
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    return subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )


def test_windows_wizard_defaults_to_repair_for_incomplete_installation():
    content = WIZARD.read_text(encoding="utf-8")
    footprint = content.split("function CareQueueIsInstalled(): Boolean;", 1)[1]
    footprint = footprint.split("function GetInstalledNetworkMode(): String;", 1)[0]
    assert "CareQueueDataDirectory" not in footprint
    assert "CareQueueInstallStatePath" not in footprint
    assert "'backend'" in footprint
    assert "'Service'" in footprint

    repair = content.split("function CareQueueNeedsRepair(): Boolean;", 1)[1]
    repair = repair.split("function GetOperationMode(): String;", 1)[0]
    assert "not CareQueueHasCompleteApplicationFiles()" in repair
    assert "not LoadStringFromFile(CareQueueInstallStatePath, StateContent)" in repair
    assert (
        "RegKeyExists(HKLM, 'SYSTEM\\CurrentControlSet\\Services\\CareQueueApi')"
        in repair
    )
    assert (
        "RegKeyExists(HKLM, 'SYSTEM\\CurrentControlSet\\Services\\CareQueueCaddy')"
        in repair
    )
    assert "if CareQueueNeedsRepair() then\n    Result := 'Repair'" in content
    assert (
        "if CareQueueNeedsRepair() then\n      OperationModePage.Values[1] := True"
        in content
    )
    assert "InstalledVersion <> '{#MyAppVersion}'" in repair


@pytest.mark.parametrize(
    ("state", "mode", "allowed"),
    [
        ("empty", "Install", True),
        ("empty", "Repair", False),
        ("partial", "Install", False),
        ("partial", "Repair", True),
        ("partial", "Upgrade", False),
        ("complete", "Install", False),
        ("complete", "Repair", True),
        ("complete", "Upgrade", True),
    ],
)
def test_windows_installation_mode_validation(tmp_path, state, mode, allowed):
    if state != "empty":
        (tmp_path / "backend" / "authstatus_api").mkdir(parents=True)
    if state == "complete":
        for relative in (
            "frontend/dist/index.html",
            "runtime/python/python.exe",
            "vendor/caddy/caddy.exe",
        ):
            path = tmp_path / relative
            path.parent.mkdir(parents=True)
            path.touch()

    content = INSTALLER.read_text(encoding="utf-8")
    footprint = _function(content, "Test-CareQueueInstallationFootprint")
    complete = _function(content, "Test-CareQueueInstallation")
    validation = content.split("$modeValidationMessage = $null", 1)[1]
    validation = validation.split("\nif ($modeValidationMessage) {", 1)[0]
    directory = str(tmp_path).replace("'", "''")
    script = f"""
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
{footprint}
{complete}
$InstallDirectory = '{directory}'
$Mode = '{mode}'
$careQueueIsInstalled = Test-CareQueueInstallation -InstallDirectory $InstallDirectory
$careQueueHasInstallationFootprint = Test-CareQueueInstallationFootprint -InstallDirectory $InstallDirectory
$modeValidationMessage = $null{validation}
ConvertTo-Json -InputObject ($null -eq $modeValidationMessage) -Compress
"""
    assert json.loads(_run(script).stdout) is allowed


@pytest.mark.parametrize(
    ("installed", "incoming", "allowed"),
    [
        ("0.7.3", "0.7.3", True),
        ("0.7.2", "0.7.3", False),
        ("0.7.4", "0.7.3", False),
        ("", "0.7.3", True),
    ],
)
def test_windows_repair_rejects_cross_version_replacement(installed, incoming, allowed):
    content = INSTALLER.read_text(encoding="utf-8")
    helpers = "\n".join(
        _function(content, name)
        for name in (
            "Test-CareQueueVersion",
            "Compare-CareQueueVersions",
            "Assert-CareQueueRepairVersion",
        )
    )
    script = f"""
$ErrorActionPreference = 'Stop'
{helpers}
try {{
    Assert-CareQueueRepairVersion -InstalledVersion '{installed}' -IncomingVersion '{incoming}'
    Write-Output 'allowed'
}} catch {{
    Write-Output 'rejected'
}}
"""
    assert (_run(script).stdout.strip() == "allowed") is allowed


def test_windows_installation_completion_is_recorded_after_health():
    production = PRODUCTION.read_text(encoding="utf-8")
    wrapper = INSTALLER.read_text(encoding="utf-8")
    assert "installation_completed = $false" in production
    health = wrapper.rindex("Assert-PostInstallationHealth `")
    completed = wrapper.rindex(
        "Set-CareQueueInstallationCompleted -InstallStatePath $installStatePath"
    )
    success = wrapper.index(
        '"Post-installation validation completed successfully."', completed
    )
    assert health < completed < success
    assert (
        "Add-Member -NotePropertyName installation_completed -NotePropertyValue $true"
        in wrapper
    )


def test_windows_missing_configuration_does_not_generate_replacement_database_keys():
    content = PRODUCTION.read_text(encoding="utf-8")
    guard = content.index(
        "The existing CareQFlow database requires its original production configuration."
    )
    assert guard < content.index("Generating independent production encryption keys...")


def test_windows_installation_completion_uses_null_backup_path():
    function = _function(
        INSTALLER.read_text(encoding="utf-8"), "Set-CareQueueInstallationCompleted"
    )
    assert "[System.IO.File]::Replace(" in function
    assert "[System.Management.Automation.Language.NullString]::Value" in function
    assert (
        "[System.IO.File]::Replace($temporaryInstallStatePath, $InstallStatePath, $null)"
        not in function
    )


def test_windows_installation_completion_replaces_existing_metadata(tmp_path):
    state_path = tmp_path / "install-state.json"
    original = {
        "installed_version": "0.7.4",
        "installation_completed": False,
        "schema_version": 1,
    }
    state_path.write_text(json.dumps(original), encoding="utf-8")
    function = _function(
        INSTALLER.read_text(encoding="utf-8"), "Set-CareQueueInstallationCompleted"
    )
    path = str(state_path).replace("'", "''")
    script = f"""
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
{function}
Set-CareQueueInstallationCompleted -InstallStatePath '{path}'
Set-CareQueueInstallationCompleted -InstallStatePath '{path}'
"""
    _run(script)
    assert json.loads(state_path.read_text(encoding="utf-8-sig")) == {
        **original,
        "installation_completed": True,
    }
    assert list(tmp_path.iterdir()) == [state_path]
