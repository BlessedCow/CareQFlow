from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]


def test_production_runtime_permissions_are_restricted_before_environment_creation():
    content = (ROOT / "deployment/windows/install-production.ps1").read_text(
        encoding="utf-8"
    )
    assert "S-1-5-32-544" in content
    assert "S-1-5-18" in content
    assert "$acl.SetAccessRuleProtection($true, $false)" in content
    assert "$installerGrant" not in content
    assert content.index(
        "Protect-CareQFlowRuntimeDirectory -Path $DataDirectory"
    ) < content.index("$environmentContent = @")


def test_privileged_environment_import_rejects_non_application_variables():
    for path in (
        "deployment/windows/run-api.ps1",
        "deployment/windows/run-backup.ps1",
        "deployment/windows/install-production.ps1",
        "deployment/windows/installer/invoke-install.ps1",
    ):
        content = (ROOT / path).read_text(encoding="utf-8")
        assert "^AUTHSTATUS_[A-Z0-9_]+$" in content
