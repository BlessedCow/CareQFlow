import base64
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

WINDOWS = Path(__file__).resolve().parents[4] / "deployment/windows"


def test_service_verifier_uses_unambiguous_scope():
    source = (WINDOWS / "verify-runtime-security.ps1").read_text(encoding="utf-8")
    check = source.split("function Test-Check {", 1)[1].split("\nfunction ", 1)[0]
    assert "$CheckLabel" in check
    assert "$Name" not in check
    assert "$checkOutput.Count -ne 1" in check
    assert "$checkOutput[0] -isnot [bool]" in check
    assert "$cause.Message" in check
    assert "foreach ($serviceName in @($apiName, $proxyName))" in source
    assert "Test-ServiceControlPolicy -Name $serviceName" in source
    assert "$null -eq $security.DiscretionaryAcl" in source


def test_token_inspection_only_adjusts_callers_privilege_and_restores_it():
    source = (WINDOWS / "ServiceSecurity.ps1").read_text(encoding="utf-8")
    helper = source.split("private static IntPtr OpenInspectionToken(uint pid)", 1)[1]
    helper = helper.split("\n    }\n}", 1)[0]
    assert "OpenProcessToken(process, 0x000A" in helper
    assert "error.NativeErrorCode != 5" in helper
    assert "OpenProcessToken(GetCurrentProcess(), 0x0028" in helper
    assert "AdjustTokenPrivileges(caller" in helper
    assert "RestoreTokenPrivileges(caller" in helper
    assert "DuplicateToken(token, 2" in helper
    assert "AccessCheck(descriptor, duplicate" in helper
    assert "return allowed;" in helper
    assert 'InspectionError("AccessCheck"' in helper


@pytest.mark.skipif(
    sys.platform != "win32", reason="Requires native Windows token access checks."
)
def test_native_access_check_distinguishes_allow_deny_and_error():
    powershell = shutil.which("powershell.exe")
    if powershell is None:
        pytest.skip("Windows PowerShell is required.")
    path = str(WINDOWS / "ServiceSecurity.ps1").replace("'", "''")
    script = rf"""
$ErrorActionPreference = 'Stop'
. '{path}'
Initialize-CareQFlowSecurityNative
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
foreach ($allowed in @($true,$false)) {{
    $ace = if ($allowed) {{ "(A;;0x1;;;$sid)" }} else {{ "(D;;0x1;;;$sid)" }}
    $sd = [Security.AccessControl.RawSecurityDescriptor]::new("O:${{sid}}G:SYD:$ace")
    $bytes = New-Object byte[] $sd.BinaryLength
    $sd.GetBinaryForm($bytes, 0)
    if ([CareQFlowSecurity.Native]::CanAccess([uint32]$PID,$bytes,1) -ne $allowed) {{
        throw 'Unexpected native access result.'
    }}
}}
$invalid = [Security.AccessControl.RawSecurityDescriptor]::new("O:${{sid}}D:(A;;0x1;;;$sid)")
$bytes = New-Object byte[] $invalid.BinaryLength
$invalid.GetBinaryForm($bytes, 0)
$failed = $false
try {{ [void][CareQFlowSecurity.Native]::CanAccess([uint32]$PID,$bytes,1) }}
catch {{ $failed = $true }}
if (-not $failed) {{ throw 'Invalid security descriptor did not fail closed.' }}
"""
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    result = subprocess.run(
        [
            powershell,
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            encoded,
        ],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
