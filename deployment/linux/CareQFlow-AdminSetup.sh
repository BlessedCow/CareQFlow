#!/usr/bin/env bash

set -Eeuo pipefail

SETUP_STATUS_URL="${SETUP_STATUS_URL:-http://127.0.0.1:8000/api/security/setup-initial-admin/status}"
SETUP_URL="${SETUP_URL:-http://127.0.0.1:8000/api/security/setup-initial-admin}"
APPLICATION_ORIGIN="${APPLICATION_ORIGIN:-https://careqflow.local}"
APPLICATION_HOST_HEADER=""
ENVIRONMENT_FILE="/etc/carequeue/carequeue.env"
INITIAL_ADMIN_SETUP_TOKEN=""
ADMIN_SETUP_TEMP_DIRECTORY=""

cleanup_admin_setup() {
    if [[ -n "${ADMIN_SETUP_TEMP_DIRECTORY}" ]]; then
        rm -f -- "${ADMIN_SETUP_TEMP_DIRECTORY}/response.json" "${ADMIN_SETUP_TEMP_DIRECTORY}/payload.json"
        rmdir -- "${ADMIN_SETUP_TEMP_DIRECTORY}"
    fi
}

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

require_command() {
    command -v "$1" >/dev/null 2>&1 \
        || fail "Required command was not found: $1"
}

get_application_host_header() {
    python3 - "${APPLICATION_ORIGIN}" <<'PY'
import sys
from urllib.parse import urlsplit

origin = sys.argv[1].strip()

try:
    parsed = urlsplit(origin)
    port = parsed.port
except ValueError:
    raise SystemExit(1)

if parsed.scheme.lower() != "https":
    raise SystemExit(1)

if not parsed.hostname:
    raise SystemExit(1)

if parsed.username is not None or parsed.password is not None:
    raise SystemExit(1)

if parsed.path not in {"", "/"}:
    raise SystemExit(1)

if parsed.query or parsed.fragment:
    raise SystemExit(1)

host = parsed.hostname

if ":" in host and not host.startswith("["):
    host = f"[{host}]"

if port is not None:
    host = f"{host}:{port}"

print(host)
PY
}

get_initial_admin_setup_token() {
    if [[ ! -f "${ENVIRONMENT_FILE}" ]]; then
        printf '%s\n' \
            'CareQFlow initial administrator setup configuration was not found.' \
            >&2
        return 1
    fi

    INITIAL_ADMIN_SETUP_TOKEN="$(
        awk \
            -F= \
            '$1 == "AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN" {
                sub(/^[^=]*=/, "", $0)
                print $0
                exit
            }' \
            "${ENVIRONMENT_FILE}"
    )"

    if (( ${#INITIAL_ADMIN_SETUP_TOKEN} < 32 )); then
        printf '%s\n' \
            'CareQFlow initial administrator setup authorization is not configured correctly.' \
            >&2
        return 1
    fi
}

get_setup_status() {
    curl \
        --silent \
        --show-error \
        --fail \
        --header "Host: ${APPLICATION_HOST_HEADER}" \
        --header "X-CareQFlow-Setup-Token: ${INITIAL_ADMIN_SETUP_TOKEN}" \
        "${SETUP_STATUS_URL}"
}

setup_is_available() {
    local response

    response="$(get_setup_status)" \
        || fail "Unable to check CareQFlow initial admin setup status."

    python3 - "${response}" <<'PY'
import json
import sys

payload = json.loads(sys.argv[1])

raise SystemExit(
    0 if payload.get("setup_available") is True else 1
)
PY
}

create_admin() {
    local username
    local password
    local password_confirmation
    local payload_file
    local response_file
    local http_status

    printf '\n'
    printf 'CareQFlow First-Time Admin Setup\n'
    printf '================================\n\n'

    printf 'Username must be a valid email address (example: admin@example.com).\n'
    read -r -p 'Admin username: ' username

    if [[ -z "${username}" ]]; then
        fail "Enter an email address for the admin username (example: admin@example.com)."
    fi

    while true; do
        read -r -s -p 'Admin password: ' password
        printf '\n'

        read -r -s -p 'Confirm admin password: ' password_confirmation
        printf '\n'

        if [[ "${password}" != "${password_confirmation}" ]]; then
            printf 'Passwords do not match. Try again.\n\n'
            continue
        fi

        break
    done

    trap cleanup_admin_setup EXIT
    ADMIN_SETUP_TEMP_DIRECTORY="$(mktemp -d)"
    response_file="${ADMIN_SETUP_TEMP_DIRECTORY}/response.json"
    payload_file="${ADMIN_SETUP_TEMP_DIRECTORY}/payload.json"
    umask 077

USERNAME="${username}" \
PASSWORD="${password}" \
python3 - "${payload_file}" <<'PY'
import json
import os
import pathlib
import sys

path = pathlib.Path(sys.argv[1])

path.write_text(
    json.dumps(
        {
            "username": os.environ["USERNAME"],
            "password": os.environ["PASSWORD"],
        }
    )
)
PY

    chmod 0600 "${payload_file}"

    unset password
    unset password_confirmation

    http_status="$(
        curl \
            --silent \
            --show-error \
            --output "${response_file}" \
            --write-out '%{http_code}' \
            --request POST \
            --header "Host: ${APPLICATION_HOST_HEADER}" \
            --header "X-CareQFlow-Setup-Token: ${INITIAL_ADMIN_SETUP_TOKEN}" \
            --header 'Content-Type: application/json' \
            --data-binary "@${payload_file}" \
            "${SETUP_URL}"
    )"

    if [[ "${http_status}" == "201" ]]; then
        printf '\nInitial administrator account created successfully.\n'
        printf 'Open CareQFlow at: %s\n' "${APPLICATION_ORIGIN}"

        return
    fi

    printf '\nCareQFlow rejected the setup request.\n'

    if [[ "${http_status}" == "422" ]]; then
        printf 'Check that the username is a valid email address (example: admin@example.com).\n'
    elif [[ -s "${response_file}" ]]; then
        python3 - "${response_file}" <<'PY'
import json
import pathlib
import sys

path = pathlib.Path(sys.argv[1])

try:
    payload = json.loads(path.read_text())
except Exception:
    print(path.read_text())
else:
    detail = payload.get("detail")

    if detail:
        print(detail)
    else:
        print(json.dumps(payload))
PY
    fi

    fail "Initial administrator account was not created."
}

main() {
    require_command curl
    require_command python3

    APPLICATION_HOST_HEADER="$(get_application_host_header)" \
        || fail "Application origin is not a valid HTTPS origin."

    get_initial_admin_setup_token \
        || fail "Unable to load initial administrator setup authorization."

    if ! setup_is_available; then
        printf 'Initial admin setup is already complete.\n'
        printf 'Open CareQFlow at: %s\n' "${APPLICATION_ORIGIN}"
        exit 0
    fi

    create_admin
}

main "$@"
