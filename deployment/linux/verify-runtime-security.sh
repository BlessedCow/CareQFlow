#!/usr/bin/env bash

# Read-only validation of the packaged Linux production installation.
set -Eeuo pipefail

readonly INSTALL_DIRECTORY=/opt/carequeue
readonly DATA_DIRECTORY=/var/lib/carequeue
readonly CONFIG_DIRECTORY=/etc/carequeue
readonly LOG_DIRECTORY=/var/log/carequeue
readonly API_USER=carequeue
readonly CADDY_USER=carequeue-caddy
readonly CADDY_BINARY="${INSTALL_DIRECTORY}/deployment/linux/vendor/caddy"
readonly CADDY_SOCKET=/run/carequeue-caddy/admin.sock

failures=0
checks=0

check() {
    local description="$1"
    shift
    checks=$((checks + 1))
    if "$@"; then
        printf 'PASS: %s\n' "${description}"
    else
        printf 'FAIL: %s\n' "${description}" >&2
        failures=$((failures + 1))
    fi
}

identity_matches() {
    local service="$1" account="$2" pid expected actual
    [[ "$(systemctl show --property=User --value "${service}")" == "${account}" ]] || return 1
    [[ "$(systemctl show --property=Group --value "${service}")" == "${account}" ]] || return 1
    pid="$(systemctl show --property=MainPID --value "${service}")" || return 1
    [[ "${pid}" =~ ^[1-9][0-9]*$ ]] || return 1
    expected="$(id -u "${account}")" || return 1
    actual="$(ps -o euid= -p "${pid}" | tr -d '[:space:]')" || return 1
    [[ "${expected}" != 0 && "${actual}" == "${expected}" ]]
}

account_is_isolated() {
    local account="$1"
    [[ "$(id -u "${account}")" != 0 && "$(id -Gn "${account}")" == "${account}" ]]
}

check_mode() {
    local path="$1" owner="$2" group="$3" mode="$4"
    [[ -e "${path}" && ! -L "${path}" ]] || return 1
    [[ "$(stat -c '%U:%G:%a' -- "${path}")" == "${owner}:${group}:${mode}" ]]
}

cannot_access() {
    local account="$1" operation="$2" path="$3"
    [[ -e "${path}" && ! -L "${path}" ]] || return 1
    id "${account}" >/dev/null 2>&1 || return 1
    local status=0
    runuser -u "${account}" -- test "${operation}" "${path}" || status=$?
    # Only an ordinary negative test is success. A broken runuser is not.
    [[ "${status}" == 1 ]]
}

can_access() {
    local account="$1" operation="$2" path="$3"
    [[ -e "${path}" && ! -L "${path}" ]] || return 1
    runuser -u "${account}" -- test "${operation}" "${path}"
}

verify_binary() {
    local expected actual
    local manifest="${CADDY_BINARY%/*}/sha256.txt"
    [[ -f "${manifest}" && ! -L "${manifest}" ]] || return 1
    expected="$(<"${manifest}")"
    expected="${expected%$'\r'}"
    [[ "${expected}" =~ ^[[:xdigit:]]{64}$ ]] || return 1
    actual="$(sha256sum -- "${CADDY_BINARY}")" || return 1
    actual="${actual%% *}"
    [[ "${actual,,}" == "${expected,,}" ]]
}

verify_proxy_socket() {
    [[ -S "${CADDY_SOCKET}" && ! -L "${CADDY_SOCKET}" ]] || return 1
    curl --fail --silent --show-error --max-time 10 --output /dev/null \
        --unix-socket "${CADDY_SOCKET}" http://localhost/config/
}

verify_no_tcp_admin() {
    local listeners
    listeners="$(ss -H -ltn 'sport = :2019')" || return 1
    [[ -z "${listeners}" ]]
}

verify_health() {
    local path="$1"
    curl --fail --silent --show-error --max-time 15 --output /dev/null \
        --resolve careqflow.local:443:127.0.0.1 "https://careqflow.local${path}"
}

main() {
    [[ "${EUID}" == 0 ]] || { printf 'Run this verifier as root.\n' >&2; exit 1; }
    local tool
    for tool in systemctl stat id ps tr runuser sha256sum curl ss; do
        command -v "${tool}" >/dev/null 2>&1 || {
            printf 'Required verification tool missing: %s\n' "${tool}" >&2
            exit 1
        }
    done

    check 'API active' systemctl is-active --quiet carequeue-api.service
    check 'HTTPS proxy active' systemctl is-active --quiet carequeue-caddy.service
    check 'Backup schedule active' systemctl is-active --quiet carequeue-backup.timer
    check 'API process uses its dedicated identity' identity_matches carequeue-api.service "${API_USER}"
    check 'Caddy process uses its dedicated identity' identity_matches carequeue-caddy.service "${CADDY_USER}"
    check 'API account has no supplementary groups' account_is_isolated "${API_USER}"
    check 'Caddy account has no supplementary groups' account_is_isolated "${CADDY_USER}"
    check 'Configuration directory is root-owned' check_mode "${CONFIG_DIRECTORY}" root root 711
    check 'Data parent is root-owned' check_mode "${DATA_DIRECTORY}" root root 711
    check 'Production configuration is API-only' check_mode "${CONFIG_DIRECTORY}/carequeue.env" root "${API_USER}" 640
    check 'Caddyfile is proxy-only' check_mode "${CONFIG_DIRECTORY}/Caddyfile" root "${CADDY_USER}" 640
    check 'TLS storage is private' check_mode "${DATA_DIRECTORY}/caddy" "${CADDY_USER}" "${CADDY_USER}" 700
    check 'Database directory is private' check_mode "${DATA_DIRECTORY}/data" "${API_USER}" "${API_USER}" 700
    check 'Backups directory is private' check_mode "${DATA_DIRECTORY}/backups" "${API_USER}" "${API_USER}" 700
    check 'Restore directory is private' check_mode "${DATA_DIRECTORY}/restores" "${API_USER}" "${API_USER}" 700
    check 'Installer recovery directory is root-only' check_mode "${DATA_DIRECTORY}/recovery" root root 700
    check 'Installer log directory is root-only' check_mode "${LOG_DIRECTORY}" root root 700
    check 'Caddy administration runtime directory is private' check_mode /run/carequeue-caddy "${CADDY_USER}" "${CADDY_USER}" 700
    check 'Caddy cannot read backend keys' cannot_access "${CADDY_USER}" -r "${CONFIG_DIRECTORY}/carequeue.env"
    check 'Caddy cannot traverse the database directory' cannot_access "${CADDY_USER}" -x "${DATA_DIRECTORY}/data"
    check 'Caddy cannot traverse backups' cannot_access "${CADDY_USER}" -x "${DATA_DIRECTORY}/backups"
    check 'Caddy cannot traverse restored databases' cannot_access "${CADDY_USER}" -x "${DATA_DIRECTORY}/restores"
    check 'API cannot traverse TLS storage' cannot_access "${API_USER}" -x "${DATA_DIRECTORY}/caddy"
    check 'API cannot traverse Caddy admin directory' cannot_access "${API_USER}" -x /run/carequeue-caddy
    check 'API cannot modify installer recovery metadata' cannot_access "${API_USER}" -w "${DATA_DIRECTORY}/recovery"
    check 'API cannot modify installer logs' cannot_access "${API_USER}" -w "${LOG_DIRECTORY}"
    check 'API can read production configuration' can_access "${API_USER}" -r "${CONFIG_DIRECTORY}/carequeue.env"
    check 'API can traverse its Python executable directory' can_access "${API_USER}" -x "${INSTALL_DIRECTORY}/backend/.venv/bin"
    check 'API can write its database directory' can_access "${API_USER}" -w "${DATA_DIRECTORY}/data"
    check 'API can write its backup directory' can_access "${API_USER}" -w "${DATA_DIRECTORY}/backups"
    check 'Caddy can read the frontend' can_access "${CADDY_USER}" -r "${INSTALL_DIRECTORY}/frontend/dist/index.html"
    check 'Caddy cannot modify the frontend' cannot_access "${CADDY_USER}" -w "${INSTALL_DIRECTORY}/frontend/dist"
    check 'API cannot modify installed backend code' cannot_access "${API_USER}" -w "${INSTALL_DIRECTORY}/backend"
    check 'Caddy binary owner and permissions' check_mode "${CADDY_BINARY}" root root 755
    check 'Caddy binary matches packaged checksum' verify_binary
    check 'Caddy private administration socket responds' verify_proxy_socket
    check 'No TCP administration listener on port 2019' verify_no_tcp_admin
    check 'Trusted HTTPS live health' verify_health /api/health/live
    check 'Trusted HTTPS readiness' verify_health /api/health/ready

    printf '\n%d checks, %d failures.\n' "${checks}" "${failures}"
    (( failures == 0 ))
}

main "$@"
