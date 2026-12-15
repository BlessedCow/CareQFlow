from pathlib import Path

WINDOWS = Path(__file__).resolve().parents[4] / "deployment/windows"
LAUNCHER = "Invoke-CareQFlowVerifierAsSystem.ps1"


def read(path: str) -> str:
    return (WINDOWS / path).read_text(encoding="utf-8")


def test_system_verifier_is_required_and_packaged():
    builder = read("installer/build-payload.ps1")
    assert f'Join-Path $deploymentSourceDirectory "{LAUNCHER}"' in builder
    assert f'Join-Path $payloadWindowsDeploymentDirectory "{LAUNCHER}"' in builder
    assert 'Join-Path $deploymentSourceDirectory "*"' in builder
    assert f'"deployment/windows/{LAUNCHER}"' in read(
        "installer/validate-release-package.ps1"
    )
    assert 'Join-Path $resolvedSourceDirectory "deployment\\windows"' in read(
        "install-production.ps1"
    )


def test_system_verifier_stages_in_private_directory_before_execution():
    launcher = read(LAUNCHER)
    assert "[Environment]::Is64BitProcess" in launcher
    assert "WindowsBuiltInRole]::Administrator" in launcher
    assert "SetAccessRuleProtection($true, $false)" in launcher
    assert "[IO.Directory]::CreateDirectory($directory, $acl)" in launcher
    assert launcher.index("CreateDirectory($directory, $acl)") < launcher.index(
        "Copy-Item"
    )
    assert launcher.index("Copy-Item") < launcher.index("Register-ScheduledTask")
    assert "'S-1-5-18' -LogonType ServiceAccount" in launcher
    assert "'S-1-5-32-544'" in launcher
    assert "'ServiceSecurity.ps1', 'verify-runtime-security.ps1'" in launcher
    assert "ReparsePoint" in launcher
    assert "Get-Content -LiteralPath $stdout" in launcher
    assert "Unregister-ScheduledTask" in launcher.split("finally {", 1)[1]
    assert "Remove-Item -LiteralPath $directory" in launcher.split("finally {", 1)[1]
    assert launcher.rstrip().endswith("exit $result")
    assert "Add-LocalGroupMember" not in launcher
    assert "Remove-LocalGroupMember" not in launcher
