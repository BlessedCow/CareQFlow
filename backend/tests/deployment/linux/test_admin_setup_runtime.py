from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[4] / "deployment/linux/CareQFlow-AdminSetup.sh"

pytestmark = pytest.mark.skipif(
    sys.platform != "linux" or shutil.which("bash") is None,
    reason="Linux admin setup runtime tests require Linux and Bash.",
)


@pytest.mark.parametrize(
    ("mode", "exit_code", "message"),
    [
        ("success", 0, "Initial administrator account created successfully."),
        ("rejected", 1, "Initial administrator account was not created."),
        ("invalid_username", 1, "Check that the username is a valid email address"),
        ("transport", 7, ""),
        ("complete", 0, "Initial admin setup is already complete."),
    ],
)
def test_admin_setup_cleans_temporary_credentials(tmp_path, mode, exit_code, message):
    config = tmp_path / "carequeue.env"
    config.write_text("AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=" + "a" * 64 + "\n")
    script = tmp_path / "setup.sh"
    script.write_text(
        SCRIPT.read_text().replace(
            'ENVIRONMENT_FILE="/etc/carequeue/carequeue.env"',
            f'ENVIRONMENT_FILE="{config}"',
        )
    )
    mock_bin = tmp_path / "bin"
    mock_bin.mkdir()
    temp_dir = tmp_path / "temp"
    temp_dir.mkdir()
    curl = mock_bin / "curl"
    curl.write_text(
        '''#!/usr/bin/env bash
set -eu
if [[ "${*: -1}" == */status ]]; then
    if [[ "$TEST_MODE" == complete ]]; then
        printf '{"setup_available":false}'
    else
        printf '{"setup_available":true}'
    fi
    exit 0
fi
while (( $# )); do
    case "$1" in
        --output) response="$2"; shift ;;
        --data-binary) payload="${2#@}"; shift ;;
    esac
    shift
done
[[ $(stat -c %a "$payload") == 600 ]]
[[ $(stat -c %a "$(dirname "$payload")") == 700 ]]
case "$TEST_MODE" in
    success) printf '{}' > "$response"; printf 201 ;;
    rejected) printf '{"detail":"Rejected"}' > "$response"; printf 400 ;;
    invalid_username) printf '{"detail":[{"input":"sensitive-test-input"}]}' > "$response"; printf 422 ;;
    transport) exit 7 ;;
    *) exit 99 ;;
esac
'''
    )
    curl.chmod(0o700)
    result = subprocess.run(
        ["bash", str(script)],
        input="admin@example.com\nTest-password-123\nTest-password-123\n",
        capture_output=True,
        text=True,
        check=False,
        env={
            **os.environ,
            "PATH": f"{mock_bin}:{os.environ['PATH']}",
            "TMPDIR": str(temp_dir),
            "TEST_MODE": mode,
        },
    )
    assert result.returncode == exit_code, result.stderr
    assert message in result.stdout + result.stderr
    if mode != "complete":
        assert "Username must be a valid email address (example: admin@example.com)." in result.stdout
    assert "sensitive-test-input" not in result.stdout + result.stderr
    assert "unbound variable" not in result.stderr
    assert list(temp_dir.iterdir()) == []
