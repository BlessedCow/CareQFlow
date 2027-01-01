#!/usr/bin/env bash

set -Eeuo pipefail

APPLICATION_ORIGIN="${APPLICATION_ORIGIN:-https://careqflow.local}"
NETWORK_MODE="${NETWORK_MODE:-LocalOnly}"
LOCAL_APPLICATION_ORIGIN="https://careqflow.local"

INSTALL_DIRECTORY="${INSTALL_DIRECTORY:-/opt/carequeue}"
DATA_DIRECTORY="${DATA_DIRECTORY:-/var/lib/carequeue}"
CONFIG_DIRECTORY="${CONFIG_DIRECTORY:-/etc/carequeue}"
LOG_DIRECTORY="${LOG_DIRECTORY:-/var/log/carequeue}"

CAREQUEUE_USER="${CAREQUEUE_USER:-carequeue}"
CAREQUEUE_GROUP="${CAREQUEUE_GROUP:-carequeue}"
CADDY_USER="carequeue-caddy"
CADDY_GROUP="carequeue-caddy"

SCRIPT_DIRECTORY="$(
    cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1
    pwd
)"

SOURCE_DIRECTORY="$(
    cd -- "${SCRIPT_DIRECTORY}/../.." >/dev/null 2>&1
    pwd
)"

NETWORK_ACCESS_SCRIPT="${SOURCE_DIRECTORY}/deployment/linux/networking/Set-CareQFlowNetworkAccess.sh"
CLIENT_TRUST_EXPORT_SCRIPT="${SOURCE_DIRECTORY}/deployment/linux/networking/Export-CareQFlowClientTrust.sh"

RELEASE_METADATA_FILE="${SOURCE_DIRECTORY}/carequeue-release.env"
RELEASE_METADATA_SCHEMA=""
RELEASE_APP_VERSION=""
RELEASE_PACKAGE_PLATFORM=""

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

require_root() {
    if [[ "${EUID}" -ne 0 ]]; then
        fail "CareQFlow installation must be run as root."
    fi
}

validate_network_mode() {
    case "${NETWORK_MODE}" in
        LocalOnly|SecureLan|Tailscale)
            ;;
        *)
            fail \
                "Network mode must be LocalOnly, SecureLan, or Tailscale. " \
                "Received: ${NETWORK_MODE}"
            ;;
    esac
}

validate_secure_lan_origin() {
    if [[ "${NETWORK_MODE}" != "SecureLan" ]]; then
        return
    fi

    if ! python3 - "${APPLICATION_ORIGIN}" <<'PY'
import ipaddress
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

if port not in {None, 443}:
    raise SystemExit(1)

try:
    address = ipaddress.IPv4Address(parsed.hostname)
except ipaddress.AddressValueError:
    raise SystemExit(1)

private_networks = (
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.168.0.0/16"),
)

if not any(address in network for network in private_networks):
    raise SystemExit(1)
PY
    then
        fail \
            "SecureLan requires an HTTPS origin using a private " \
            "RFC1918 IPv4 address on port 443."
    fi
}

validate_tailscale_origin() {
    if [[ "${NETWORK_MODE}" != "Tailscale" ]]; then
        return
    fi

    if ! python3 - "${APPLICATION_ORIGIN}" <<'PY'
import ipaddress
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

if port not in {None, 443}:
    raise SystemExit(1)

try:
    address = ipaddress.IPv4Address(parsed.hostname)
except ipaddress.AddressValueError:
    raise SystemExit(1)

tailscale_network = ipaddress.IPv4Network("100.64.0.0/10")

if address not in tailscale_network:
    raise SystemExit(1)
PY
    then
        fail \
            "Tailscale requires an HTTPS origin using a " \
            "100.64.0.0/10 IPv4 address on port 443."
    fi
}

validate_application_origin() {
    if ! python3 - "${APPLICATION_ORIGIN}" <<'PY'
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

if port is not None and not 1 <= port <= 65535:
    raise SystemExit(1)
PY
    then
        fail \
            "Application origin must be an absolute HTTPS origin " \
            "containing only a hostname and optional port."
    fi
}

validate_release_metadata() {
    if [[ ! -f "${RELEASE_METADATA_FILE}" ]]; then
        fail \
            "CareQFlow release metadata was not found: " \
            "${RELEASE_METADATA_FILE}"
    fi

    RELEASE_METADATA_SCHEMA=""
    RELEASE_APP_VERSION=""
    RELEASE_PACKAGE_PLATFORM=""

    while IFS='=' read -r key value; do
        case "${key}" in
            CAREQUEUE_RELEASE_METADATA_SCHEMA)
                RELEASE_METADATA_SCHEMA="${value}"
                ;;
            CAREQUEUE_APP_VERSION)
                RELEASE_APP_VERSION="${value}"
                ;;
            CAREQUEUE_PACKAGE_PLATFORM)
                RELEASE_PACKAGE_PLATFORM="${value}"
                ;;
        esac
    done < "${RELEASE_METADATA_FILE}"

    if [[ "${RELEASE_METADATA_SCHEMA}" != "1" ]]; then
        fail \
            "Unsupported CareQFlow release metadata schema: " \
            "${RELEASE_METADATA_SCHEMA:-missing}"
    fi

    if [[ -z "${RELEASE_APP_VERSION}" ]]; then
        fail "CareQFlow release metadata does not contain an application version."
    fi

    if [[ ! "${RELEASE_APP_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        fail \
            "Invalid CareQFlow application version in release metadata: " \
            "${RELEASE_APP_VERSION}"
    fi

    if [[ "${RELEASE_PACKAGE_PLATFORM}" != "linux" ]]; then
        fail \
            "CareQFlow package platform is not compatible with this installer: " \
            "${RELEASE_PACKAGE_PLATFORM:-missing}"
    fi

    printf 'CareQFlow release metadata validated: version %s\n' \
        "${RELEASE_APP_VERSION}"
}

detect_distribution() {
    if [[ ! -f /etc/os-release ]]; then
        fail "Unable to identify the Linux distribution."
    fi

    # shellcheck disable=SC1091
    source /etc/os-release

    DISTRO_ID="${ID:-unknown}"
    DISTRO_VERSION="${VERSION_ID:-unknown}"

    case "${DISTRO_ID}" in
        ubuntu|debian|linuxmint|fedora|arch)
            ;;
        *)
            fail "Unsupported Linux distribution: ${DISTRO_ID} ${DISTRO_VERSION}."
            ;;
    esac

    printf 'Detected Linux distribution: %s %s\n' \
        "${DISTRO_ID}" \
        "${DISTRO_VERSION}"
}

install_system_dependencies() {
    printf 'Installing CareQFlow system dependencies...\n'

    case "${DISTRO_ID}" in
        ubuntu|debian|linuxmint)
            export DEBIAN_FRONTEND=noninteractive

            apt-get update

            apt-get install -y \
                ca-certificates \
                curl \
                libsqlcipher-dev \
                iproute2 \
                python3 \
                python3-dev \
                python3-pip \
                python3-venv \
                build-essential
            ;;
        fedora)
            dnf install -y \
                ca-certificates \
                curl \
                sqlcipher-devel \
                iproute \
                python3 \
                python3-devel \
                python3-pip \
                gcc \
                gcc-c++ \
                make
            ;;
        arch)
            pacman -Syu --noconfirm

            pacman -S --needed --noconfirm \
                ca-certificates \
                curl \
                sqlcipher \
                iproute2 \
                python \
                python-pip \
                base-devel
            ;;
        *)
            fail "No dependency installer is configured for ${DISTRO_ID}."
            ;;
    esac
}

ensure_service_account() {
    if getent group "${CAREQUEUE_GROUP}" >/dev/null 2>&1; then
        printf 'CareQFlow group already exists.\n'
    else
        groupadd --system "${CAREQUEUE_GROUP}"
    fi

    if id "${CAREQUEUE_USER}" >/dev/null 2>&1; then
        printf 'CareQFlow service account already exists.\n'
        return
    fi

    local nologin_shell

    nologin_shell="$(command -v nologin || true)"

    if [[ -z "${nologin_shell}" ]]; then
        nologin_shell="/usr/sbin/nologin"
    fi

    useradd \
        --system \
        --gid "${CAREQUEUE_GROUP}" \
        --home-dir "${DATA_DIRECTORY}" \
        --no-create-home \
        --shell "${nologin_shell}" \
        "${CAREQUEUE_USER}"
}

ensure_caddy_account() {
    if ! getent group "${CADDY_GROUP}" >/dev/null; then
        groupadd --system "${CADDY_GROUP}"
    fi
    if ! id "${CADDY_USER}" >/dev/null 2>&1; then
        local nologin_shell
        nologin_shell="$(command -v nologin || printf '%s' /usr/sbin/nologin)"
        useradd --system --gid "${CADDY_GROUP}" \
            --home-dir "${DATA_DIRECTORY}/caddy" --no-create-home \
            --shell "${nologin_shell}" "${CADDY_USER}"
    fi
    [[ "$(id -u "${CAREQUEUE_USER}")" != 0 ]] || fail "API must not run as root."
    [[ "$(id -u "${CADDY_USER}")" != 0 ]] || fail "Caddy must not run as root."
    [[ "$(id -u "${CADDY_USER}")" != "$(id -u "${CAREQUEUE_USER}")" ]] \
        || fail "Caddy and API must use distinct accounts."
    [[ "$(id -Gn "${CADDY_USER}")" == "${CADDY_GROUP}" ]] \
        || fail "Caddy account has unexpected group memberships."
    [[ "$(id -Gn "${CAREQUEUE_USER}")" == "${CAREQUEUE_GROUP}" ]] \
        || fail "API account has unexpected group memberships."
}

stop_services_for_permission_migration() {
    local unit
    for unit in carequeue-backup.timer carequeue-backup.service carequeue-caddy.service carequeue-api.service; do
        if systemctl cat "${unit}" >/dev/null 2>&1; then
            systemctl stop "${unit}"
        fi
    done
}

create_directories() {
    printf 'Creating CareQFlow directories...\n'
    local path unsafe
    for path in "${INSTALL_DIRECTORY}" "${DATA_DIRECTORY}" "${CONFIG_DIRECTORY}" \
        "${LOG_DIRECTORY}" "${DATA_DIRECTORY}/data" "${DATA_DIRECTORY}/backups" \
        "${DATA_DIRECTORY}/restores" "${DATA_DIRECTORY}/recovery" "${DATA_DIRECTORY}/caddy"; do
        [[ ! -L "${path}" ]] || fail "Unexpected symbolic link: ${path}"
    done

    install -d -o root -g "${CAREQUEUE_GROUP}" -m 0751 "${INSTALL_DIRECTORY}"
    install -d -o root -g root -m 0711 "${DATA_DIRECTORY}" "${CONFIG_DIRECTORY}"
    install -d -o "${CAREQUEUE_USER}" -g "${CAREQUEUE_GROUP}" -m 0700 \
        "${DATA_DIRECTORY}/data" "${DATA_DIRECTORY}/backups" \
        "${DATA_DIRECTORY}/restores"
    # Installer logs and application rollback artifacts are administrator-owned.
    install -d -o root -g root -m 0700 "${DATA_DIRECTORY}/recovery" "${LOG_DIRECTORY}"

    # Preserve the existing certificate authority and keys when migrating identities.
    # Never follow links or change ownership of multiply linked files as root.
    install -d -o root -g root -m 0700 "${DATA_DIRECTORY}/caddy"
    unsafe="$(find "${DATA_DIRECTORY}/caddy" -xdev \
        \( -type l -o \( ! -type d ! -type f \) -o \( -type f -links +1 \) \) -print -quit)"
    [[ -z "${unsafe}" ]] || fail "Unsafe entry in existing Caddy storage."
    find "${DATA_DIRECTORY}/caddy" -xdev -type d -exec chmod 0700 {} +
    find "${DATA_DIRECTORY}/caddy" -xdev -type f -exec chmod 0600 {} +
    find "${DATA_DIRECTORY}/caddy" -xdev -exec chown --no-dereference "${CADDY_USER}:${CADDY_GROUP}" {} +
    install -d -o "${CADDY_USER}" -g "${CADDY_GROUP}" -m 0700 \
        "${DATA_DIRECTORY}/caddy/data" "${DATA_DIRECTORY}/caddy/config"
}

copy_application_files() {
    printf 'Installing CareQFlow application files...\n'

    rm -rf \
        "${INSTALL_DIRECTORY}/LICENSE" \
        "${INSTALL_DIRECTORY}/LICENSES" \
        "${INSTALL_DIRECTORY}/backend" \
        "${INSTALL_DIRECTORY}/frontend" \
        "${INSTALL_DIRECTORY}/deployment"

    mkdir -p \
        "${INSTALL_DIRECTORY}/LICENSES" \
        "${INSTALL_DIRECTORY}/backend" \
        "${INSTALL_DIRECTORY}/frontend" \
        "${INSTALL_DIRECTORY}/deployment"

    if [[ ! -f "${SOURCE_DIRECTORY}/LICENSE" ]]; then
        fail "CareQFlow license notice was not found in the release package."
    fi

    if [[ ! -f "${SOURCE_DIRECTORY}/LICENSES/BUSL-1.1.txt" ]]; then
        fail "CareQFlow BUSL 1.1 license text was not found in the release package."
    fi

    if [[ ! -f "${SOURCE_DIRECTORY}/LICENSES/MIT.txt" ]]; then
        fail "CareQFlow historical MIT license text was not found in the release package."
    fi

    cp -a --no-preserve=context \
        "${SOURCE_DIRECTORY}/LICENSE" \
        "${INSTALL_DIRECTORY}/LICENSE"

    cp -a --no-preserve=context \
        "${SOURCE_DIRECTORY}/LICENSES/." \
        "${INSTALL_DIRECTORY}/LICENSES/"

    cp -a --no-preserve=context \
        "${SOURCE_DIRECTORY}/backend/." \
        "${INSTALL_DIRECTORY}/backend/"

    cp -a --no-preserve=context \
        "${SOURCE_DIRECTORY}/deployment/." \
        "${INSTALL_DIRECTORY}/deployment/"

    if [[ -d "${SOURCE_DIRECTORY}/frontend/dist" ]]; then
        mkdir -p "${INSTALL_DIRECTORY}/frontend/dist"

        cp -a --no-preserve=context \
            "${SOURCE_DIRECTORY}/frontend/dist/." \
            "${INSTALL_DIRECTORY}/frontend/dist/"
    else
        fail "A prebuilt production frontend was not found at frontend/dist."
    fi

    chown -R root:"${CAREQUEUE_GROUP}" "${INSTALL_DIRECTORY}"
    chmod -R go-w "${INSTALL_DIRECTORY}"
    chmod 0751 "${INSTALL_DIRECTORY}" "${INSTALL_DIRECTORY}/deployment" \
        "${INSTALL_DIRECTORY}/deployment/linux" "${INSTALL_DIRECTORY}/deployment/linux/vendor"
    chmod 0755 "${INSTALL_DIRECTORY}/frontend"
    chmod -R a+rX "${INSTALL_DIRECTORY}/frontend/dist"
    chmod -R g+rX,go-w "${INSTALL_DIRECTORY}/backend"
    chmod 0750 "${INSTALL_DIRECTORY}/backend"

    if command -v restorecon >/dev/null 2>&1; then
        restorecon -RF "${INSTALL_DIRECTORY}"
    fi
}

create_python_environment() {
    local backend_directory
    local virtual_environment

    backend_directory="${INSTALL_DIRECTORY}/backend"
    virtual_environment="${backend_directory}/.venv"

    printf 'Creating CareQFlow Python environment...\n'

    rm -rf "${virtual_environment}"

    python3 -m venv "${virtual_environment}"

    "${virtual_environment}/bin/python" \
        -m pip install \
        --upgrade \
        pip \
        setuptools \
        wheel

    printf 'Installing CareQFlow backend dependencies...\n'

    "${virtual_environment}/bin/python" \
        -m pip install \
        --requirement "${backend_directory}/requirements.txt"

    printf 'Validating the CareQFlow backend...\n'

    (
        cd "${backend_directory}"

        "${virtual_environment}/bin/python" \
            -c 'import authstatus_api.main'

        "${virtual_environment}/bin/python" \
            -c 'from authstatus_api.pdf_intake.ocr import validate_ocr_runtime; validate_ocr_runtime()'
    )

    chown -R root:"${CAREQUEUE_GROUP}" "${virtual_environment}"
    chmod -R g+rX,go-w "${virtual_environment}"
}

generate_fernet_key() {
    python3 - <<'PY'
import base64
import secrets

print(
    base64.urlsafe_b64encode(
        secrets.token_bytes(32)
    ).decode("ascii")
)
PY
}

generate_random_secret() {
    python3 - <<'PY'
import base64
import secrets

print(
    base64.urlsafe_b64encode(
        secrets.token_bytes(48)
    ).decode("ascii").rstrip("=")
)
PY
}

read_install_state_value() {
    local key="$1"
    local state_file

    state_file="${CONFIG_DIRECTORY}/install-state.env"

    if [[ ! -f "${state_file}" ]]; then
        return
    fi

    awk \
        -F= \
        -v requested_key="${key}" \
        '$1 == requested_key {
            sub(/^[^=]*=/, "", $0)
            print $0
            exit
        }' \
        "${state_file}"
}

build_cors_origins() {
    if [[ "${NETWORK_MODE}" != "LocalOnly" ]]; then
        printf \
            '["%s","%s"]\n' \
            "${LOCAL_APPLICATION_ORIGIN}" \
            "${APPLICATION_ORIGIN%/}"

        return
    fi

    printf \
        '["%s"]\n' \
        "${LOCAL_APPLICATION_ORIGIN}"
}

create_environment_file() {
    umask 0077

    local environment_file
    local database_path
    local backup_directory
    local restore_directory
    local field_encryption_key
    local backup_encryption_key
    local sqlcipher_key
    local initial_admin_setup_token
    local existing_initial_admin_setup_token
    local cors_origins
    local previous_application_origin
    local previous_managed_cors_origins

    environment_file="${CONFIG_DIRECTORY}/carequeue.env"

    database_path="${DATA_DIRECTORY}/data/auth_tracker.sqlcipher.db"
    backup_directory="${DATA_DIRECTORY}/backups"
    restore_directory="${DATA_DIRECTORY}/restores"
    cors_origins="$(build_cors_origins)"

    previous_application_origin="$(
        read_install_state_value \
            "CAREQUEUE_APPLICATION_ORIGIN"
    )"

    previous_managed_cors_origins=""

    if [[ -n "${previous_application_origin}" ]]; then
        previous_managed_cors_origins="$(
            printf \
                '["%s","%s"]' \
                "${LOCAL_APPLICATION_ORIGIN}" \
                "${previous_application_origin%/}"
        )"
    fi

    if [[ -f "${environment_file}" ]]; then
        printf '%s\n' \
            'Existing CareQFlow production configuration found. Preserving it.'

        existing_initial_admin_setup_token="$(
            awk \
                -F= \
                '$1 == "AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN" {
                    sub(/^[^=]*=/, "", $0)
                    print $0
                    exit
                }' \
                "${environment_file}"
        )"

        if (( ${#existing_initial_admin_setup_token} >= 32 )); then
            initial_admin_setup_token="${existing_initial_admin_setup_token}"
        else
            printf '%s\n' \
                'Generating initial administrator setup authorization token...'

            initial_admin_setup_token="$(generate_random_secret)"
        fi

        local migrated_environment_file

        migrated_environment_file="${environment_file}.tmp"

        awk \
            -v current_cors="${cors_origins}" \
            -v previous_cors="${previous_managed_cors_origins}" \
            '
            /^AUTHSTATUS_ALLOW_UNSAFE_DATABASE_PATH=/ {
                next
            }
            /^AUTHSTATUS_ALLOW_UNSAFE_STORAGE_PATHS=/ {
                next
            }
            /^AUTHSTATUS_PRODUCTION_DATA_ROOT=/ {
                next
            }
            /^AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=/ {
                next
            }
            $0 == "AUTHSTATUS_CORS_ORIGINS=[\"https://carequeue.local\"]" {
                printf "AUTHSTATUS_CORS_ORIGINS=%s\n", current_cors
                next
            }
            $0 == "AUTHSTATUS_CORS_ORIGINS=[\"https://careqflow.local\"]" {
                printf "AUTHSTATUS_CORS_ORIGINS=%s\n", current_cors
                next
            }
            previous_cors != "" && $0 == "AUTHSTATUS_CORS_ORIGINS=" previous_cors {
                printf "AUTHSTATUS_CORS_ORIGINS=%s\n", current_cors
                next
            }
            {
                print
            }
        ' "${environment_file}" > "${migrated_environment_file}"

        printf 'AUTHSTATUS_PRODUCTION_DATA_ROOT=%s\n' \
            "${DATA_DIRECTORY}" \
            >> "${migrated_environment_file}"

        printf 'AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=%s\n' \
            "${initial_admin_setup_token}" \
            >> "${migrated_environment_file}"

        mv \
            "${migrated_environment_file}" \
            "${environment_file}"

        chown root:"${CAREQUEUE_GROUP}" "${environment_file}"
        chmod 0640 "${environment_file}"

        printf '%s\n' \
            'Production path configuration migrated to the trusted data root.'

        return
    fi

    if [[ -e "${database_path}" ]]; then
        fail "The existing CareQFlow database requires its original production configuration. Restore it before retrying."
    fi

    printf 'Generating independent CareQFlow encryption keys...\n'

    field_encryption_key="$(generate_fernet_key)"
    backup_encryption_key="$(generate_fernet_key)"
    sqlcipher_key="$(generate_random_secret)"
    initial_admin_setup_token="$(generate_random_secret)"

    if [[ "${field_encryption_key}" == "${backup_encryption_key}" ]]; then
        fail "Generated encryption keys must be independent."
    fi

    cat > "${environment_file}" <<EOF
AUTHSTATUS_APP_ENVIRONMENT=production
AUTHSTATUS_ENCRYPTION_KEY=${field_encryption_key}
AUTHSTATUS_INITIAL_ADMIN_SETUP_TOKEN=${initial_admin_setup_token}
AUTHSTATUS_SQLCIPHER_KEY=${sqlcipher_key}
AUTHSTATUS_BACKUP_ENCRYPTION_KEY=${backup_encryption_key}
AUTHSTATUS_DATABASE_PATH=${database_path}
AUTHSTATUS_PRODUCTION_DATA_ROOT=${DATA_DIRECTORY}
AUTHSTATUS_BACKUP_DIRECTORY=${backup_directory}
AUTHSTATUS_BACKUP_RETENTION_DAYS=90
AUTHSTATUS_BACKUP_MINIMUM_COUNT=5
AUTHSTATUS_RESTORE_DIRECTORY=${restore_directory}
AUTHSTATUS_CORS_ORIGINS=${cors_origins}
AUTHSTATUS_SESSION_COOKIE_SECURE=true
AUTHSTATUS_SESSION_COOKIE_NAME=carequeue_session
AUTHSTATUS_CSRF_COOKIE_NAME=carequeue_csrf
AUTHSTATUS_CSRF_HEADER_NAME=X-CSRF-Token
EOF

    chown root:"${CAREQUEUE_GROUP}" "${environment_file}"
    chmod 0640 "${environment_file}"

    printf 'CareQFlow production configuration created.\n'
}

write_installation_state() {
    local state_file

    state_file="${CONFIG_DIRECTORY}/install-state.env"

    cat > "${state_file}" <<EOF
CAREQUEUE_INSTALL_STATE_SCHEMA=1
CAREQUEUE_INSTALLED_VERSION=${RELEASE_APP_VERSION}
CAREQUEUE_PACKAGE_PLATFORM=${RELEASE_PACKAGE_PLATFORM}
CAREQUEUE_INSTALL_DIRECTORY=${INSTALL_DIRECTORY}
CAREQUEUE_DATA_DIRECTORY=${DATA_DIRECTORY}
CAREQUEUE_CONFIG_DIRECTORY=${CONFIG_DIRECTORY}
CAREQUEUE_NETWORK_MODE=${NETWORK_MODE}
CAREQUEUE_APPLICATION_ORIGIN=${APPLICATION_ORIGIN}
CAREQUEUE_HOSTS_ENTRY_MANAGED=true
EOF

    chown root:"${CAREQUEUE_GROUP}" "${state_file}"
    chmod 0640 "${state_file}"
}

install_systemd_units() {
    printf 'Installing CareQFlow systemd units...\n'

    install \
        -o root \
        -g root \
        -m 0644 \
        "${SOURCE_DIRECTORY}/deployment/linux/systemd/carequeue-api.service" \
        "/etc/systemd/system/carequeue-api.service"

    install \
        -o root \
        -g root \
        -m 0644 \
        "${SOURCE_DIRECTORY}/deployment/linux/systemd/carequeue-backup.service" \
        "/etc/systemd/system/carequeue-backup.service"

    install \
        -o root \
        -g root \
        -m 0644 \
        "${SOURCE_DIRECTORY}/deployment/linux/systemd/carequeue-backup.timer" \
        "/etc/systemd/system/carequeue-backup.timer"

    install \
        -o root \
        -g root \
        -m 0644 \
        "${SOURCE_DIRECTORY}/deployment/linux/systemd/carequeue-caddy.service" \
        "/etc/systemd/system/carequeue-caddy.service"

    systemctl daemon-reload
}

validate_packaged_caddy() {
    local vendor="${SOURCE_DIRECTORY}/deployment/linux/vendor"
    local expected actual

    [[ "$(uname -m)" == "x86_64" ]] || fail "This release requires Linux x86_64."
    [[ -f "${vendor}/caddy" && ! -L "${vendor}/caddy" ]] || fail "Packaged Caddy is missing."
    [[ -f "${vendor}/sha256.txt" && ! -L "${vendor}/sha256.txt" ]] || fail "Packaged Caddy checksum is missing."
    expected="$(<"${vendor}/sha256.txt")"
    expected="${expected%$'\r'}"
    [[ "${expected}" =~ ^[[:xdigit:]]{64}$ ]] || fail "Invalid packaged Caddy checksum."
    actual="$(sha256sum -- "${vendor}/caddy")"
    actual="${actual%% *}"
    [[ "${actual,,}" == "${expected,,}" ]] || fail "Packaged Caddy checksum mismatch."
}

install_caddy() {
    local binary="${INSTALL_DIRECTORY}/deployment/linux/vendor/caddy"
    local expected actual version
    expected="$(<"${INSTALL_DIRECTORY}/deployment/linux/vendor/sha256.txt")"
    expected="${expected%$'\r'}"
    actual="$(sha256sum -- "${binary}")"
    actual="${actual%% *}"
    [[ "${actual,,}" == "${expected,,}" ]] || fail "Installed Caddy checksum mismatch."
    chown root:root "${binary}"
    chmod 0755 "${binary}"
    version="$("${binary}" version)"
    [[ "${version}" == "v2.11.9 "* || "${version}" == "v2.11.9" ]] || fail "Unexpected packaged Caddy version."
}

disable_default_caddy_service() {
    printf 'Ensuring the default Caddy service is not running...\n'

    if systemctl list-unit-files caddy.service \
        >/dev/null 2>&1
    then
        systemctl disable --now caddy.service \
            2>/dev/null || true
    fi
}

install_caddy_configuration() {
    printf 'Installing CareQFlow Caddy configuration...\n'

    local caddy_site_addresses
    local application_authority

    caddy_site_addresses="careqflow.local"

    if [[ "${NETWORK_MODE}" != "LocalOnly" ]]; then
        application_authority="${APPLICATION_ORIGIN#https://}"
        application_authority="${application_authority%/}"

        caddy_site_addresses="${caddy_site_addresses}, ${application_authority}"
    fi

    chown root:root "${CONFIG_DIRECTORY}"
    chmod 0711 "${CONFIG_DIRECTORY}"

    install \
        -o root \
        -g "${CADDY_GROUP}" \
        -m 0640 \
        "${SOURCE_DIRECTORY}/deployment/linux/Caddyfile" \
        "${CONFIG_DIRECTORY}/Caddyfile"

    python3 \
        - "${CONFIG_DIRECTORY}/Caddyfile" \
        "${caddy_site_addresses}" <<'PY'
from pathlib import Path
import sys

config_path = Path(sys.argv[1])
site_addresses = sys.argv[2]

content = config_path.read_text(encoding="utf-8")

expected = "careqflow.local {"

if expected not in content:
    raise SystemExit(
        "CareQFlow Caddy configuration does not contain "
        "the expected site address."
    )

content = content.replace(
    expected,
    f"{site_addresses} {{",
    1,
)

config_path.write_text(
    content,
    encoding="utf-8",
)
PY

    runuser -u "${CADDY_USER}" -- env \
        XDG_DATA_HOME="${DATA_DIRECTORY}/caddy/data" \
        XDG_CONFIG_HOME="${DATA_DIRECTORY}/caddy/config" \
        "${INSTALL_DIRECTORY}/deployment/linux/vendor/caddy" validate \
        --config "${CONFIG_DIRECTORY}/Caddyfile" \
        --adapter caddyfile
}

configure_local_hostname() {
    local hosts_file
    local hostname_pattern
    local legacy_managed_pattern

    hosts_file="/etc/hosts"

    legacy_managed_pattern='^[[:space:]]*127\.0\.0\.1[[:space:]]+carequeue\.local[[:space:]]+#[[:space:]]*(CareQueue|CareQFlow)[[:space:]]*$'

    hostname_pattern='(^|[[:space:]])careqflow\.local([[:space:]]|$)'

    if grep -Eq "${legacy_managed_pattern}" "${hosts_file}"; then
        printf '%s\n' \
            'Removing legacy CareQueue local hostname entry...'

        sed \
            -i \
            -E \
            "/${legacy_managed_pattern}/d" \
            "${hosts_file}"
    fi

    if grep -Eq "${hostname_pattern}" "${hosts_file}"; then
        printf '%s\n' \
            'careqflow.local is already present in /etc/hosts.'
        return
    fi

    printf '%s\n' \
        'Adding careqflow.local to /etc/hosts...'

    printf '\n127.0.0.1 careqflow.local # CareQFlow\n' \
        >> "${hosts_file}"
}

configure_network_access() {
    printf 'Configuring CareQFlow network access...\n'

    if [[ ! -f "${NETWORK_ACCESS_SCRIPT}" ]]; then
        fail \
            "CareQFlow network access script was not found: " \
            "${NETWORK_ACCESS_SCRIPT}"
    fi

    bash \
        "${NETWORK_ACCESS_SCRIPT}" \
        --network-mode "${NETWORK_MODE}" \
        --application-origin "${APPLICATION_ORIGIN}" \
        --config-directory "${CONFIG_DIRECTORY}"
}

start_services() {
    printf 'Starting CareQFlow services...\n'

    systemctl enable carequeue-api.service
    systemctl enable carequeue-caddy.service
    systemctl enable carequeue-backup.timer

    systemctl restart carequeue-api.service
    systemctl restart carequeue-caddy.service
    systemctl start carequeue-backup.timer
}

trust_caddy_root_certificate() {
    printf 'Trusting the CareQFlow Caddy root certificate...\n'

    local maximum_attempts
    local attempt

    maximum_attempts=30

    for ((attempt = 1; attempt <= maximum_attempts; attempt++)); do
        if XDG_DATA_HOME="${DATA_DIRECTORY}/caddy/data" \
            XDG_CONFIG_HOME="${DATA_DIRECTORY}/caddy/config" \
            "${INSTALL_DIRECTORY}/deployment/linux/vendor/caddy" trust \
                --config "${CONFIG_DIRECTORY}/Caddyfile" \
                --adapter caddyfile
            then
            printf 'Caddy root certificate trusted successfully.\n'
            return
        fi

        if (( attempt < maximum_attempts )); then
            printf \
                'Caddy trust attempt %d of %d failed. Retrying...\n' \
                "${attempt}" \
                "${maximum_attempts}"

            sleep 1
        fi
    done

    fail "Unable to trust the CareQFlow Caddy root certificate."
}

export_client_trust() {
    local client_trust_directory

    client_trust_directory="${DATA_DIRECTORY}/ClientTrust"

    if [[ "${NETWORK_MODE}" == "LocalOnly" ]]; then
        rm -rf "${client_trust_directory}"

        printf '%s\n' \
            "CareQFlow client trust export is disabled for LocalOnly mode."

        return
    fi

    printf 'Preparing CareQFlow client trust package...\n'

    if [[ ! -f "${CLIENT_TRUST_EXPORT_SCRIPT}" ]]; then
        fail \
            "CareQFlow client trust export script was not found: " \
            "${CLIENT_TRUST_EXPORT_SCRIPT}"
    fi

    bash \
        "${CLIENT_TRUST_EXPORT_SCRIPT}" \
        --data-directory "${DATA_DIRECTORY}" \
        --output-directory "${client_trust_directory}" \
        --application-origin "${APPLICATION_ORIGIN}"
}

validate_services() {
    printf 'Validating CareQFlow systemd services...\n'

    systemctl is-active --quiet carequeue-api.service \
        || fail "carequeue-api.service is not running."

    systemctl is-active --quiet carequeue-caddy.service \
        || fail "carequeue-caddy.service is not running."

    systemctl is-enabled --quiet carequeue-backup.timer \
        || fail "carequeue-backup.timer is not enabled."
}

validate_http_endpoint() {
    local name
    local url
    local maximum_attempts
    local attempt
    local response_code

    name="$1"
    url="$2"
    maximum_attempts="${3:-30}"

    for ((attempt = 1; attempt <= maximum_attempts; attempt++)); do
        response_code="$(
            curl \
                --silent \
                --show-error \
                --output /dev/null \
                --write-out '%{http_code}' \
                --connect-timeout 5 \
                --max-time 10 \
                "${url}" \
                || true
        )"

        if [[ "${response_code}" =~ ^2[0-9][0-9]$ ]] \
            || [[ "${response_code}" =~ ^3[0-9][0-9]$ ]]
        then
            printf \
                '%s validation succeeded with HTTP %s.\n' \
                "${name}" \
                "${response_code}"

            return
        fi

        printf \
            '%s validation failed at %s (attempt %d of %d, HTTP %s).\n' \
            "${name}" \
            "${url}" \
            "${attempt}" \
            "${maximum_attempts}" \
            "${response_code:-none}"

        if (( attempt < maximum_attempts )); then
            sleep 2
        fi
    done

    fail "${name} validation failed at ${url} after ${maximum_attempts} attempts."
}

validate_post_installation_health() {
    printf 'Running CareQFlow post installation validation...\n'

    local application_origin
    local local_application_origin

    application_origin="${APPLICATION_ORIGIN%/}"
    local_application_origin="${LOCAL_APPLICATION_ORIGIN%/}"

    validate_services

    validate_http_endpoint \
        "HTTPS frontend" \
        "${application_origin}/"

    validate_http_endpoint \
        "API live health check" \
        "${application_origin}/api/health/live"

    validate_http_endpoint \
        "API readiness health check" \
        "${application_origin}/api/health/ready"

    if [[ "${NETWORK_MODE}" != "LocalOnly" ]]; then
        validate_http_endpoint \
            "Local HTTPS frontend" \
            "${local_application_origin}/"

        validate_http_endpoint \
            "Local API live health check" \
            "${local_application_origin}/api/health/live"

        validate_http_endpoint \
            "Local API readiness health check" \
            "${local_application_origin}/api/health/ready"
    fi

    printf 'CareQFlow post installation validation completed successfully.\n'
}

validate_source() {
    local required_paths=(
        "carequeue-release.env"
        "backend/authstatus_api"
        "backend/scripts"
        "backend/requirements.txt"
        "backend/authstatus_api/pdf_intake/tessdata/eng.traineddata"
        "backend/authstatus_api/pdf_intake/tessdata/LICENSE.txt"
        "backend/authstatus_api/pdf_intake/tessdata/NOTICE.txt"
        "frontend/dist/index.html"
        "deployment/linux/vendor/caddy"
        "deployment/linux/vendor/sha256.txt"
        "deployment/linux/verify-runtime-security.sh"
        "deployment/linux/Caddyfile"
        "deployment/linux/CareQFlow-AdminSetup.sh"
        "deployment/linux/systemd/carequeue-api.service"
        "deployment/linux/systemd/carequeue-backup.service"
        "deployment/linux/systemd/carequeue-backup.timer"
        "deployment/linux/systemd/carequeue-caddy.service"
        "deployment/linux/networking/Set-CareQFlowNetworkAccess.sh"
        "deployment/linux/networking/Export-CareQFlowClientTrust.sh"
        "deployment/linux/networking/Install-CareQFlowClientTrust.sh"
    )

    local relative_path

    for relative_path in "${required_paths[@]}"; do
        if [[ ! -e "${SOURCE_DIRECTORY}/${relative_path}" ]]; then
            fail "Required CareQFlow source was not found: ${relative_path}"
        fi
    done
}

main() {
    require_root
    validate_network_mode
    validate_application_origin
    validate_secure_lan_origin
    validate_tailscale_origin
    validate_release_metadata
    detect_distribution
    validate_source
    validate_packaged_caddy
    install_system_dependencies
    ensure_service_account
    ensure_caddy_account
    stop_services_for_permission_migration
    create_directories
    install -o root -g root -m 0600 /dev/null "${CONFIG_DIRECTORY}/isolated-services-required"
    copy_application_files
    create_python_environment
    create_environment_file
    write_installation_state
    install_systemd_units
    install_caddy
    disable_default_caddy_service
    install_caddy_configuration
    configure_local_hostname
    configure_network_access
    start_services
    trust_caddy_root_certificate
    export_client_trust
    validate_post_installation_health

    printf '\n'
    printf 'CareQFlow Linux installation completed successfully.\n'
    printf 'Install directory: %s\n' "${INSTALL_DIRECTORY}"
    printf 'Data directory: %s\n' "${DATA_DIRECTORY}"
    printf 'Configuration directory: %s\n' "${CONFIG_DIRECTORY}"
}

main "$@"