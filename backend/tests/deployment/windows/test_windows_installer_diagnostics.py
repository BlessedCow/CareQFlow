from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[4]
PRODUCTION = PROJECT_ROOT / "deployment" / "windows" / "install-production.ps1"
WRAPPER = PROJECT_ROOT / "deployment" / "windows" / "installer" / "invoke-install.ps1"


def _validation_script() -> str:
    content = PRODUCTION.read_text(encoding="utf-8")
    return content.split("$backendValidationScript = @'\n", 1)[1].split("\n'@", 1)[0]


def test_windows_backend_diagnostics_omit_sensitive_validation_input(tmp_path):
    package = tmp_path / "authstatus_api"
    package.mkdir()
    (package / "__init__.py").touch()
    (package / "main.py").write_text(
        "from pydantic import BaseModel, Field\n"
        "class Settings(BaseModel):\n"
        "    value: int = Field(alias='AUTHSTATUS_SQLCIPHER_KEY')\n"
        "Settings(AUTHSTATUS_SQLCIPHER_KEY='synthetic-private-value')\n",
        encoding="utf-8",
    )
    result = subprocess.run(
        [sys.executable, "-c", _validation_script()],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    assert result.returncode == 1
    assert "Traceback" in result.stdout
    assert "ValidationError" in result.stdout
    assert "Field: AUTHSTATUS_SQLCIPHER_KEY; error type: int_parsing" in result.stdout
    assert "synthetic-private-value" not in result.stdout + result.stderr
    assert "input_value" not in result.stdout + result.stderr


@pytest.mark.parametrize(
    ("module_body", "expected"),
    [
        ("raise RuntimeError('synthetic-private-value')", "RuntimeError"),
        (
            "import nonexistent_careqflow_test_dependency",
            "Missing module: nonexistent_careqflow_test_dependency",
        ),
    ],
)
def test_windows_backend_diagnostics_handle_import_failure(
    tmp_path, module_body, expected
):
    package = tmp_path / "authstatus_api"
    package.mkdir()
    (package / "__init__.py").touch()
    (package / "main.py").write_text(module_body + "\n", encoding="utf-8")
    result = subprocess.run(
        [sys.executable, "-c", _validation_script()],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )
    assert result.returncode == 1
    assert expected in result.stdout
    assert "synthetic-private-value" not in result.stdout + result.stderr
    assert result.stderr == ""


def test_windows_backend_diagnostics_preserve_success(tmp_path):
    package = tmp_path / "authstatus_api"
    package.mkdir()
    (package / "__init__.py").touch()
    (package / "main.py").touch()

    pdf_intake = package / "pdf_intake"
    pdf_intake.mkdir()
    (pdf_intake / "__init__.py").touch()
    (pdf_intake / "ocr.py").write_text(
        "def validate_ocr_runtime():\n" "    pass\n",
        encoding="utf-8",
    )

    (tmp_path / "uvicorn.py").touch()
    result = subprocess.run(
        [sys.executable, "-c", _validation_script()],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    assert result.stdout.strip() == "CareQFlow production backend validated."


def test_windows_native_stderr_is_logged_before_exit_code_is_checked():
    content = WRAPPER.read_text(encoding="utf-8")
    capture = content.split(
        "$previousErrorActionPreference = $ErrorActionPreference", 1
    )[1]
    capture = capture.split("if ($productionInstallerExitCode -ne 0)", 1)[0]
    assert '$ErrorActionPreference = "Continue"' in capture
    assert "& powershell.exe @installerArguments 2>&1" in capture
    assert "ForEach-Object { $_.ToString() }" in capture
    assert "Tee-Object -FilePath $logPath -Append -ErrorAction Stop" in capture
    assert "$productionInstallerExitCode = $LASTEXITCODE" in capture
    assert "$ErrorActionPreference = $previousErrorActionPreference" in capture
