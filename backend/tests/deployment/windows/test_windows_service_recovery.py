from __future__ import annotations

import base64
import shutil
import subprocess
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[4]
INSTALLER = PROJECT_ROOT / "deployment" / "windows" / "installer" / "invoke-install.ps1"


def test_windows_repair_registers_missing_services_before_starting_services():
    content = INSTALLER.read_text(encoding="utf-8")
    branch = content.split('$productionInstallerExitCode = $LASTEXITCODE', 1)[1]
    branch = branch.split('$Mode -eq "Upgrade" `', 1)[1]
    branch = branch.split("\n}\ncatch {", 1)[0]

    assert '$Mode -eq "Repair"' in branch
    assert branch.index("Initialize-CareQueueMissingServices `") < branch.index("Start-Service `")
    assert branch.index(' -Name "CareQueueApi"') < branch.index(' -Name "CareQueueCaddy"')


@pytest.mark.parametrize(
    ("existing", "expected"),
    [
        ([], ["CareQueueApi", "CareQueueCaddy"]),
        (["CareQueueApi"], ["CareQueueCaddy"]),
        (["CareQueueCaddy"], ["CareQueueApi"]),
        (["CareQueueApi", "CareQueueCaddy"], []),
    ],
)
def test_windows_service_recovery_registers_only_missing_services(tmp_path, existing, expected):
    powershell = shutil.which("powershell.exe") or shutil.which("pwsh")
    if powershell is None:
        pytest.skip("PowerShell is required for service recovery validation.")

    deployment = tmp_path / "deployment" / "windows"
    deployment.mkdir(parents=True)

    for filename, service in (
        ("install-api-service.ps1", "CareQueueApi"),
        ("install-caddy-service.ps1", "CareQueueCaddy"),
    ):
        (deployment / filename).write_text(
            "param($InstallDirectory, $ServiceDirectory, $DataDirectory)\n"
            f"Write-Output 'registered:{service}'\n",
            encoding="utf-8",
        )

    content = INSTALLER.read_text(encoding="utf-8")
    helper = "function Initialize-CareQueueMissingServices {" + content.split(
        "function Initialize-CareQueueMissingServices {", 1,
    )[1].split("function Test-CareQueueVersion {", 1)[0]

    existing_services = ", ".join(f"'{service}'" for service in existing)
    install_directory = str(tmp_path).replace("'", "''")
    script = f"""
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$existing = @({existing_services})

function Get-Service {{
    param([string]$Name, $ErrorAction)
    if ($existing -contains $Name) {{
        return [pscustomobject]@{{ Name = $Name }}
    }}
}}

{helper}

Initialize-CareQueueMissingServices -InstallDirectory '{install_directory}' `
    -DataDirectory '{install_directory}'
"""
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    result = subprocess.run(
        [
            powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-EncodedCommand", encoded,
        ],
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    registered = [
        line.removeprefix("registered:")
        for line in result.stdout.splitlines()
        if line.startswith("registered:")
    ]
    assert registered == expected
