import base64
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
WRAPPER = ROOT / "deployment/windows/installer/invoke-install.ps1"
WIZARD = ROOT / "deployment/windows/installer/CareQueue.iss"


def test_backup_runner_output_is_not_returned_as_backup_path():
    content = WRAPPER.read_text(encoding="utf-8")
    helper = content.split("function New-VerifiedPreUpgradeBackup {", 1)[1].split(
        "function New-VerifiedPreUpgradeApplicationArchive {", 1
    )[0]
    assert "-EnvironmentFile $environmentFile | Out-Host" in helper
    assert "return $backupPath" in helper
    assert "$preUpgradeBackupPath -isnot [string]" in content


def test_upgrade_quiesces_before_backup_and_archive():
    content = WRAPPER.read_text(encoding="utf-8")
    stage = content.split('$preflightStage = "quiescing services and backup tasks"', 1)[
        1
    ]
    positions = [
        stage.index("Disable-ScheduledTask"),
        stage.index("GetInstances(0)"),
        stage.index("Stop-Service"),
        stage.index("WaitForStatus"),
        stage.index("$preUpgradeBackupPath = New-VerifiedPreUpgradeBackup"),
        stage.index("New-VerifiedPreUpgradeApplicationArchive"),
        stage.index("New-CareQueueUpgradeRecoveryRecord"),
    ]
    assert positions == sorted(positions)
    assert "WasRunning" in stage
    assert "Upgrade preflight failed during $preflightStage." in stage


def test_uninstall_has_distinct_progress_and_completion():
    wizard = WIZARD.read_text(encoding="utf-8")
    assert "Uninstalling CareQFlow" in wizard
    assert "CareQFlow uninstallation complete" in wizard
    assert "WizardForm.RunList.Visible := False" in wizard
    assert "Your runtime data has been preserved" in wizard


@pytest.mark.parametrize(
    "mode", ["Install", "Upgrade", "Repair", "Rollback", "Uninstall"]
)
def test_ready_page_has_operation_specific_heading(mode):
    wizard = WIZARD.read_text(encoding="utf-8")
    ready = wizard.split("if CurPageID = wpReady then", 1)[1].split(
        "procedure CurStepChanged", 1
    )[0]
    assert f"WizardForm.PageNameLabel.Caption := 'Ready to {mode}';" in ready
    assert f"WizardForm.NextButton.Caption := '&{mode}';" in ready
    assert ready.count("WizardForm.PageDescriptionLabel.Caption :=") == 5


def test_uninstall_reports_preparation_then_removal():
    wizard = WIZARD.read_text(encoding="utf-8")
    assert "StatusExtractFiles=Preparing CareQFlow operation files..." in wizard
    step = wizard.split("procedure CurStepChanged", 1)[1].split(
        "function ShouldSkipPage", 1
    )[0]
    assert "if GetOperationMode() = 'Uninstall' then" in step
    assert step.index(
        "Removing CareQFlow application files and services..."
    ) < step.index("RunCareQueueInstaller();")
    assert "WizardForm.FilenameLabel.Caption := '';" in step


def test_wizard_shows_welcome_before_operation_selection():
    wizard = WIZARD.read_text(encoding="utf-8")
    assert "DisableWelcomePage=no" in wizard
    assert "CreateInputOptionPage(\n        wpWelcome," in wizard
    assert "NetworkModeAfterPageId := wpWelcome;" in wizard


def test_wizard_explains_version_mismatch_and_installer_failure():
    wizard = WIZARD.read_text(encoding="utf-8")
    assert "Use Upgrade for a newer version or Repair for the same version." in wizard
    assert "Installed version: " in wizard
    assert "Installer version: {#MyAppVersion}" in wizard
    assert "-ResultPath " in wizard
    assert "ErrorDetail +" in wizard
    wrapper = WRAPPER.read_text(encoding="utf-8")
    assert "Set-Content -LiteralPath $script:ResultPath" in wrapper


@pytest.mark.skipif(os.name != "nt", reason="Windows PowerShell runtime test")
@pytest.mark.parametrize("exit_code", [0, 1])
def test_backup_helper_returns_only_verified_path(tmp_path, exit_code):
    powershell = shutil.which("powershell.exe")
    if powershell is None:
        pytest.skip("Windows PowerShell is required")
    content = WRAPPER.read_text(encoding="utf-8")
    helper = content.split("function New-VerifiedPreUpgradeBackup {", 1)[1].split(
        "function New-VerifiedPreUpgradeApplicationArchive {", 1
    )[0]
    install = tmp_path / "application"
    runner = install / "deployment/windows/run-backup.ps1"
    runner.parent.mkdir(parents=True)
    runner.touch()
    data = tmp_path / "runtime"
    config = data / "Config/carequeue.env"
    config.parent.mkdir(parents=True)
    config.touch()
    backups = data / "Backups"
    backups.mkdir()
    script = (
        "$ErrorActionPreference = 'Stop'\n"
        "$Mode = 'Upgrade'\n"
        "function New-VerifiedPreUpgradeBackup {" + helper + "\n" + """
function powershell.exe {
    Write-Output 'Backup runner status message'
    $path = Join-Path $env:CQF_TEST_BACKUPS 'verified.db.enc'
    Set-Content -LiteralPath $path -Value 'synthetic test data'
    (Get-Item -LiteralPath $path).LastWriteTimeUtc = [DateTime]::UtcNow.AddSeconds(1)
    $global:LASTEXITCODE = [int]$env:CQF_TEST_EXIT
}
$result = New-VerifiedPreUpgradeBackup -InstallDirectory $env:CQF_TEST_INSTALL `
    -DataDirectory $env:CQF_TEST_DATA -BackupDirectory $env:CQF_TEST_BACKUPS
if ($result -isnot [string]) { throw 'Backup helper returned multiple objects.' }
if ($result -ne (Join-Path $env:CQF_TEST_BACKUPS 'verified.db.enc')) { throw 'Wrong backup path.' }
Write-Output 'VERIFIED_SINGLE_PATH'
"""
    )
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        env={
            **os.environ,
            "CQF_TEST_INSTALL": str(install),
            "CQF_TEST_DATA": str(data),
            "CQF_TEST_BACKUPS": str(backups),
            "CQF_TEST_EXIT": str(exit_code),
        },
        capture_output=True,
        text=True,
        errors="replace",
        timeout=30,
        check=False,
    )
    if exit_code == 0:
        assert result.returncode == 0, result.stderr
        assert "VERIFIED_SINGLE_PATH" in result.stdout
    else:
        assert result.returncode != 0
        assert "Pre-upgrade backup creation or verification failed" in result.stderr
        assert "VERIFIED_SINGLE_PATH" not in result.stdout
