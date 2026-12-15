from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
WINDOWS = ROOT / "deployment/windows"


def read(path):
    return (WINDOWS / path).read_text(encoding="utf-8")


def test_probe_runs_before_build_and_compile_and_launch():
    script = read("installer/Build-TestInstaller.ps1")
    assert script.index("-File $probe") < script.index("build-payload.ps1")
    assert script.index("build-payload.ps1") < script.index("& $Compiler")
    assert script.index("& $Compiler") < script.index(
        "Start-Process -FilePath $installer"
    )
    assert "$metadata.application.backend_version" in script
    assert "installer was not rebuilt" in script
    probe = read("installer/Test-BackupTaskRuntime.ps1")
    assert "[Guid]::NewGuid()" in probe
    assert "Register-ScheduledTask" in probe
    assert "Assert-CareQFlowBackupTaskPrincipal -TaskName $name" in probe
    assert "IsInRole([Security.Principal.SecurityIdentifier]" in probe
    assert "Unregister-ScheduledTask" in probe
    assert "carequeue.env" not in probe


def test_completion_requires_actual_backup_execution():
    wrapper = read("installer/invoke-install.ps1")
    normal = wrapper.split('"Running post-installation validation..."', 1)[1]
    assert normal.index("Assert-CareQFlowBackupTaskExecution") < normal.index(
        "Set-CareQueueInstallationCompleted"
    )
    assert normal.index("Assert-CareQFlowBackupTaskExecution") < normal.index(
        "-StartupType Automatic"
    )
    policy = read("ServiceSecurity.ps1")
    check = policy.split("function Assert-CareQFlowBackupTaskExecution", 1)[1].split(
        "\nfunction ", 1
    )[0]
    assert "Start-ScheduledTask" in check
    assert "Wait-CareQFlowTaskExecution" in check
    assert "$_.Name -notin $before" in check
    assert "$new.Count -eq 0" in check
    assert "Disable-ScheduledTask" in check


def test_backup_task_retention_does_not_require_access_to_restores():
    runner = read("run-backup.ps1")
    assert "if ($scheduledExecution)" in runner
    assert "--skip-retention" in runner
    assert "$env:TEMP = $BackupDirectory" in runner
    assert "'Restores') -Writers @($api)" in read("ServiceSecurity.ps1")


def test_production_does_not_register_backup_twice():
    wrapper = read("installer/invoke-install.ps1")
    assert '"-DeferServiceActivation"' in wrapper
    production = read("install-production.ps1")
    assert "if (-not $DeferServiceActivation -and (Get-Service" in production
    assert production.index("-StartupType Disabled") < production.index(
        "Set-CareQFlowVirtualServiceAccount -Name $name"
    )
    assert production.index(
        "Set-CareQFlowVirtualServiceAccount -Name $name"
    ) < production.index("-StartupType Manual")


def test_vendor_builder_has_no_unverified_fallback():
    import json

    manifest = json.loads(read("installer/vendor-assets.json"))
    assert manifest["assets"]["caddy"]["version"] == "2.11.9"
    assert "sha256" not in manifest["assets"]["caddy"]
    assert "download_url" not in manifest["assets"]["caddy"]
    script = read("installer/build-vendor-assets.ps1")
    assert "if (-not $CaddyExecutablePath -or -not $CaddyExecutableSha256)" in script
    assert "$caddyAsset.download_url" not in script
    assert '$metadata.caddy.source = "custom"' in script
