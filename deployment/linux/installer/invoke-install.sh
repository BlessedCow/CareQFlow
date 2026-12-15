#!/usr/bin/env bash

set -Eeuo pipefail
umask 0077

MODE="${1:-}"

LOCAL_APPLICATION_ORIGIN="https://careqflow.local"

REQUESTED_NETWORK_MODE=""
REQUESTED_APPLICATION_ORIGIN=""

RESOLVED_NETWORK_MODE=""
RESOLVED_APPLICATION_ORIGIN=""

INSTALL_DIRECTORY="${INSTALL_DIRECTORY:-/opt/carequeue}"
DATA_DIRECTORY="${DATA_DIRECTORY:-/var/lib/carequeue}"
CONFIG_DIRECTORY="${CONFIG_DIRECTORY:-/etc/carequeue}"
LOG_DIRECTORY="${LOG_DIRECTORY:-/var/log/carequeue}"
BACKUP_DIRECTORY="${BACKUP_DIRECTORY:-${DATA_DIRECTORY}/backups}"

SCRIPT_DIRECTORY="$(
    cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1
    pwd
)"

LINUX_DEPLOYMENT_DIRECTORY="$(
    cd -- "${SCRIPT_DIRECTORY}/.." >/dev/null 2>&1
    pwd
)"

PACKAGE_ROOT_DIRECTORY="$(
    cd -- "${LINUX_DEPLOYMENT_DIRECTORY}/../.." >/dev/null 2>&1
    pwd
)"

RELEASE_METADATA_FILE="${PACKAGE_ROOT_DIRECTORY}/carequeue-release.env"
LICENSE_NOTICE_FILE="${PACKAGE_ROOT_DIRECTORY}/LICENSE"
INSTALL_STATE_FILE="${CONFIG_DIRECTORY}/install-state.env"

INCOMING_VERSION=""
INSTALLED_VERSION=""
PRE_UPGRADE_BACKUP_PATH=""
UPGRADE_RECOVERY_DIRECTORY="${DATA_DIRECTORY}/recovery/upgrades"
UPGRADE_RECOVERY_RECORD=""
ROLLBACK_RECOVERY_RECORD=""
ROLLBACK_PREVIOUS_VERSION=""
ROLLBACK_INCOMING_VERSION=""
ROLLBACK_BACKUP_PATH=""
ROLLBACK_APPLICATION_ARCHIVE=""
ROLLBACK_APPLICATION_SHA256=""
ROLLBACK_APPLICATION_STAGING_DIRECTORY=""
ROLLBACK_APPLICATION_STAGING_ROOT=""
PRE_UPGRADE_APPLICATION_ARCHIVE=""
PRE_UPGRADE_APPLICATION_SHA256=""
UPGRADE_APPLICATION_RECOVERY_DIRECTORY="${DATA_DIRECTORY}/recovery/applications"
FAILED_APPLICATION_ARCHIVE=""
FAILED_APPLICATION_SHA256=""
FAILED_APPLICATION_STAGING_DIRECTORY=""

INSTALL_SCRIPT="${LINUX_DEPLOYMENT_DIRECTORY}/install-production.sh"
UNINSTALL_SCRIPT="${LINUX_DEPLOYMENT_DIRECTORY}/uninstall-production.sh"

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

require_root() {
    if [[ "${EUID}" -ne 0 ]]; then
        fail "CareQFlow setup must be run as root."
    fi
}

normalize_mode() {
    MODE="$(
        printf '%s' "${MODE}" |
            tr '[:upper:]' '[:lower:]'
    )"

    case "${MODE}" in
        install|upgrade|repair|rollback|uninstall)
            ;;
        *)
            fail "Usage: $0 {install|upgrade|repair|rollback|uninstall}"
            ;;
    esac
}

parse_network_options() {
    shift

    while (( $# > 0 )); do
        case "$1" in
            --network-mode)
                if (( $# < 2 )); then
                    fail "--network-mode requires a value."
                fi

                REQUESTED_NETWORK_MODE="$2"
                shift 2
                ;;

            --application-origin)
                if (( $# < 2 )); then
                    fail "--application-origin requires a value."
                fi

                REQUESTED_APPLICATION_ORIGIN="$2"
                shift 2
                ;;

            *)
                fail \
                    "Unknown installer option: $1. " \
                    "Supported options are --network-mode and --application-origin."
                ;;
        esac
    done
}


normalize_requested_network_mode() {
    local normalized_mode

    if [[ -z "${REQUESTED_NETWORK_MODE}" ]]; then
        return
    fi

    normalized_mode="$(
        printf '%s' "${REQUESTED_NETWORK_MODE}" |
            tr '[:upper:]' '[:lower:]'
    )"

    case "${normalized_mode}" in
        localonly)
            REQUESTED_NETWORK_MODE="LocalOnly"
            ;;

        securelan)
            REQUESTED_NETWORK_MODE="SecureLan"
            ;;

        tailscale)
            REQUESTED_NETWORK_MODE="Tailscale"
            ;;

        *)
            fail \
                "Network mode must be LocalOnly, SecureLan, or Tailscale. " \
                "Received: ${REQUESTED_NETWORK_MODE}"
            ;;
    esac
}


resolve_network_configuration() {
    local installed_network_mode=""
    local installed_application_origin=""

    if [[ "${MODE}" == "rollback" || "${MODE}" == "uninstall" ]]; then
        return
    fi

    if [[ "${MODE}" == "install" ]]; then
        RESOLVED_NETWORK_MODE="${REQUESTED_NETWORK_MODE:-LocalOnly}"

        if [[ "${RESOLVED_NETWORK_MODE}" == "LocalOnly" ]]; then
            if [[ -n "${REQUESTED_APPLICATION_ORIGIN}" ]] \
                && [[ "${REQUESTED_APPLICATION_ORIGIN%/}" != "${LOCAL_APPLICATION_ORIGIN}" ]]; then
                fail \
                    "LocalOnly mode uses ${LOCAL_APPLICATION_ORIGIN}. " \
                    "Do not provide a different application origin."
            fi

            RESOLVED_APPLICATION_ORIGIN="${LOCAL_APPLICATION_ORIGIN}"
            return
        fi

        if [[ -z "${REQUESTED_APPLICATION_ORIGIN}" ]]; then
            if [[ "${RESOLVED_NETWORK_MODE}" == "Tailscale" ]]; then
                fail \
                    "Tailscale mode requires --application-origin using" \
                    "the CareQFlow host Tailscale IPv4 address."
            fi

            fail \
                "SecureLan mode requires --application-origin using " \
                "the CareQFlow host private IPv4 address."
        fi

        RESOLVED_APPLICATION_ORIGIN="${REQUESTED_APPLICATION_ORIGIN%/}"
        return
    fi

    if [[ -f "${INSTALL_STATE_FILE}" ]]; then
        installed_network_mode="$(
            read_env_value \
                "${INSTALL_STATE_FILE}" \
                "CAREQUEUE_NETWORK_MODE"
        )"

        installed_application_origin="$(
            read_env_value \
                "${INSTALL_STATE_FILE}" \
                "CAREQUEUE_APPLICATION_ORIGIN"
        )"
    fi

    if [[ -z "${installed_network_mode}" ]]; then
        installed_network_mode="LocalOnly"
    fi

    if [[ -z "${installed_application_origin}" ]]; then
        installed_application_origin="${LOCAL_APPLICATION_ORIGIN}"
    fi

    RESOLVED_NETWORK_MODE="${REQUESTED_NETWORK_MODE:-${installed_network_mode}}"

    if [[ "${RESOLVED_NETWORK_MODE}" == "LocalOnly" ]]; then
        RESOLVED_APPLICATION_ORIGIN="${LOCAL_APPLICATION_ORIGIN}"
        return
    fi

    if [[ -n "${REQUESTED_APPLICATION_ORIGIN}" ]]; then
        RESOLVED_APPLICATION_ORIGIN="${REQUESTED_APPLICATION_ORIGIN%/}"
        return
    fi

    if [[ "${installed_network_mode}" == "${RESOLVED_NETWORK_MODE}" ]]; then
        if [[ "${installed_network_mode}" == "SecureLan" ]] \
            || [[ "${installed_network_mode}" == "Tailscale" ]]; then
            RESOLVED_APPLICATION_ORIGIN="${installed_application_origin%/}"
            return
        fi
    fi

    if [[ "${RESOLVED_NETWORK_MODE}" == "Tailscale" ]]; then
        fail \
            "Tailscale mode requires --application-origin using" \
            "the CareQFlow host Tailscale IPv4 address."
    fi

    fail \
        "SecureLan mode requires --application-origin using " \
        "the CareQFlow host private IPv4 address."
}

read_env_value() {
    local file_path="$1"
    local key="$2"

    awk -F= \
        -v requested_key="${key}" \
        '$1 == requested_key {
            sub(/^[^=]*=/, "", $0)
            print $0
            exit
        }' \
        "${file_path}"
}

validate_version_string() {
    local version="$1"

    [[ "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

compare_versions() {
    local left_version="$1"
    local right_version="$2"

    local left_major
    local left_minor
    local left_patch
    local right_major
    local right_minor
    local right_patch

    IFS='.' read -r \
        left_major \
        left_minor \
        left_patch \
        <<< "${left_version}"

    IFS='.' read -r \
        right_major \
        right_minor \
        right_patch \
        <<< "${right_version}"

    if (( 10#${left_major} > 10#${right_major} )); then
        printf '1\n'
        return
    fi

    if (( 10#${left_major} < 10#${right_major} )); then
        printf '%s\n' '-1'
        return
    fi

    if (( 10#${left_minor} > 10#${right_minor} )); then
        printf '1\n'
        return
    fi

    if (( 10#${left_minor} < 10#${right_minor} )); then
        printf '%s\n' '-1'
        return
    fi

    if (( 10#${left_patch} > 10#${right_patch} )); then
        printf '1\n'
        return
    fi

    if (( 10#${left_patch} < 10#${right_patch} )); then
        printf '%s\n' '-1'
        return
    fi

    printf '0\n'
}

installation_exists() {
    [[ -d "${INSTALL_DIRECTORY}/backend" ]] \
        && [[ -f "${CONFIG_DIRECTORY}/carequeue.env" ]]
}

installation_footprint_exists() {
    local name

    for name in backend frontend deployment LICENSE LICENSES; do
        if [[ -e "${INSTALL_DIRECTORY}/${name}" ]]; then
            return 0
        fi
    done

    return 1
}

validate_mode() {
    case "${MODE}" in
        install)
            if installation_footprint_exists; then
                fail "CareQFlow is already installed. Use upgrade or repair."
            fi
            ;;

        repair)
            if ! installation_footprint_exists; then
                fail "CareQFlow is not currently installed. Use install."
            fi
            ;;

        upgrade|rollback)
            if ! installation_exists; then
                fail "CareQFlow is not currently installed. Use install."
            fi
            ;;

        uninstall)
            if ! installation_exists; then
                fail "CareQFlow is not currently installed. Use install."
            fi
            ;;
    esac
}

require_license_acceptance() {
    local response

    if [[ "${MODE}" != "install" && "${MODE}" != "upgrade" ]]; then
        return
    fi

    if [[ ! -f "${LICENSE_NOTICE_FILE}" ]]; then
        fail \
            "CareQFlow license notice was not found: " \
            "${LICENSE_NOTICE_FILE}"
    fi

    printf '\n'
    printf '%s\n' 'CareQFlow License Agreement'
    printf '%s\n' '==========================='
    printf '\n'

    cat "${LICENSE_NOTICE_FILE}"

    printf '\n'
    printf '%s\n' \
        'You must accept the CareQFlow license terms to continue.'

    while true; do
        printf '%s' 'Type ACCEPT to agree and continue: '

        if ! IFS= read -r response; then
            fail "License acceptance was not provided."
        fi

        case "${response}" in
            ACCEPT)
                printf '%s\n' \
                    'CareQFlow license terms accepted.'
                printf '\n'
                return
                ;;

            *)
                printf '%s\n' \
                    'License terms were not accepted. Installation cancelled.'
                exit 1
                ;;
        esac
    done
}

validate_upgrade_version() {
    local comparison

    if [[ "${MODE}" != "upgrade" ]] && [[ "${MODE}" != "repair" ]]; then
        return
    fi

    if [[ ! -f "${RELEASE_METADATA_FILE}" ]]; then
        fail \
            "CareQFlow release metadata was not found: " \
            "${RELEASE_METADATA_FILE}"
    fi

    INCOMING_VERSION="$(
        read_env_value \
            "${RELEASE_METADATA_FILE}" \
            "CAREQUEUE_APP_VERSION"
    )"

    if ! validate_version_string "${INCOMING_VERSION}"; then
        fail \
            "Incoming CareQFlow package has an invalid application version: " \
            "${INCOMING_VERSION:-missing}"
    fi

    if [[ ! -f "${INSTALL_STATE_FILE}" ]]; then
        printf '%s\n' \
            'Installed CareQFlow version metadata is unavailable. Continuing legacy upgrade validation.'
        return
    fi

    INSTALLED_VERSION="$(
        read_env_value \
            "${INSTALL_STATE_FILE}" \
            "CAREQUEUE_INSTALLED_VERSION"
    )"

    if [[ -z "${INSTALLED_VERSION}" ]]; then
        printf '%s\n' \
            'Installed CareQFlow version metadata is unavailable. Continuing legacy upgrade validation.'
        return
    fi

    if ! validate_version_string "${INSTALLED_VERSION}"; then
        fail \
            "Installed CareQFlow version metadata is invalid: " \
            "${INSTALLED_VERSION}"
    fi

    comparison="$(
        compare_versions \
            "${INCOMING_VERSION}" \
            "${INSTALLED_VERSION}"
    )"

    if [[ "${MODE}" == "repair" ]]; then
        if [[ "${comparison}" != "0" ]]; then
            fail "Repair requires the installed CareQFlow version (${INSTALLED_VERSION}). " \
                "Use the matching installer to repair, or upgrade for a newer release."
        fi
        return
    fi

    case "${comparison}" in
        1)
            printf \
                'Validated CareQFlow upgrade path: %s -> %s\n' \
                "${INSTALLED_VERSION}" \
                "${INCOMING_VERSION}"
            ;;

        0)
            fail \
                "CareQFlow ${INCOMING_VERSION} is already installed. " \
                "Use repair instead of upgrade."
            ;;

        -1)
            fail \
                "CareQFlow downgrade refused: installed version " \
                "${INSTALLED_VERSION}, incoming version ${INCOMING_VERSION}."
            ;;

        *)
            fail "Unable to compare CareQFlow release versions."
            ;;
    esac
}

create_verified_pre_upgrade_backup() {
    local backup_service
    local backup_script
    local backup_marker
    local backup_path

    if [[ "${MODE}" != "upgrade" ]]; then
        return
    fi

    backup_service="/etc/systemd/system/carequeue-backup.service"
    backup_script="${INSTALL_DIRECTORY}/backend/scripts/create_encrypted_backup.py"

    if [[ ! -f "${backup_service}" ]]; then
        fail \
            "CareQFlow upgrade requires the installed backup service: " \
            "${backup_service}"
    fi

    if [[ ! -f "${backup_script}" ]]; then
        fail \
            "CareQFlow upgrade requires the installed backup script: " \
            "${backup_script}"
    fi

    if [[ ! -f "${CONFIG_DIRECTORY}/carequeue.env" ]]; then
        fail \
            "CareQFlow upgrade requires the production configuration: " \
            "${CONFIG_DIRECTORY}/carequeue.env"
    fi

    mkdir -p "${BACKUP_DIRECTORY}"

    backup_marker="$(
        mktemp \
            "${BACKUP_DIRECTORY}/.carequeue-pre-upgrade-marker.XXXXXX"
    )"

    chmod 0600 "${backup_marker}"

    printf 'Creating and verifying pre-upgrade encrypted backup...\n'

    if ! systemctl start carequeue-backup.service; then
        rm -f "${backup_marker}"

        fail \
            "Pre-upgrade backup creation or verification failed. " \
            "The CareQFlow application has not been replaced."
    fi

    backup_path="$(
        find "${BACKUP_DIRECTORY}" \
            -maxdepth 1 \
            -type f \
            -name '*.db.enc' \
            -newer "${backup_marker}" \
            -printf '%T@ %p\n' |
            sort -nr |
            head -n 1 |
            cut -d' ' -f2-
    )"

    rm -f "${backup_marker}"

    if [[ -z "${backup_path}" ]]; then
        fail \
            "The CareQFlow backup service completed but no new " \
            "pre-upgrade backup could be identified. " \
            "The CareQFlow application has not been replaced."
    fi

    if [[ ! -s "${backup_path}" ]]; then
        fail \
            "The pre-upgrade backup is missing or empty: " \
            "${backup_path}"
    fi

    PRE_UPGRADE_BACKUP_PATH="${backup_path}"

    printf 'Verified pre-upgrade backup: %s\n' "${PRE_UPGRADE_BACKUP_PATH}"
}

create_verified_pre_upgrade_application_archive() {
    local archive_name
    local checksum_path
    local calculated_checksum
    local -a application_archive_paths

    if [[ "${MODE}" != "upgrade" ]]; then
        return
    fi

    if [[ -z "${INSTALLED_VERSION}" ]]; then
        printf '%s\n' \
            "Installed version metadata is unavailable; application rollback payload will not be created for this legacy upgrade."
        return
    fi

    if ! validate_version_string "${INSTALLED_VERSION}"; then
        fail \
            "Cannot preserve the installed application because its version metadata is invalid: ${INSTALLED_VERSION}"
    fi

    if [[ ! -d "${INSTALL_DIRECTORY}/backend" ]] \
        || [[ ! -d "${INSTALL_DIRECTORY}/frontend" ]] \
        || [[ ! -d "${INSTALL_DIRECTORY}/deployment" ]]; then
        fail \
            "Cannot preserve the installed CareQFlow application because required application directories are missing."
    fi

    mkdir -p "${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}"
    chmod 0750 "${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}"

    archive_name="$(
        printf \
            'carequeue-application-%s.tar.gz' \
            "${INSTALLED_VERSION}"
    )"

    PRE_UPGRADE_APPLICATION_ARCHIVE="${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}/${archive_name}"

    checksum_path="${PRE_UPGRADE_APPLICATION_ARCHIVE}.sha256"

    printf \
        'Preserving installed CareQFlow %s application payload...\n' \
        "${INSTALLED_VERSION}"

    rm -f \
        "${PRE_UPGRADE_APPLICATION_ARCHIVE}" \
        "${checksum_path}"

    application_archive_paths=(
        backend
        frontend
        deployment
    )

    if [[ -f "${INSTALL_DIRECTORY}/LICENSE" ]]; then
        application_archive_paths+=(LICENSE)
    fi

    if [[ -d "${INSTALL_DIRECTORY}/LICENSES" ]]; then
        application_archive_paths+=(LICENSES)
    fi

    tar \
        --create \
        --gzip \
        --file "${PRE_UPGRADE_APPLICATION_ARCHIVE}" \
        --directory "${INSTALL_DIRECTORY}" \
        --exclude='backend/.venv' \
        "${application_archive_paths[@]}"

    if [[ ! -s "${PRE_UPGRADE_APPLICATION_ARCHIVE}" ]]; then
        fail \
            "The pre-upgrade application archive was not created successfully."
    fi

    PRE_UPGRADE_APPLICATION_SHA256="$(
        sha256sum "${PRE_UPGRADE_APPLICATION_ARCHIVE}" |
            awk '{print $1}'
    )"

    if [[ ! "${PRE_UPGRADE_APPLICATION_SHA256}" =~ ^[0-9a-f]{64}$ ]]; then
        fail \
            "Unable to calculate the pre-upgrade application archive checksum."
    fi

    printf '%s  %s\n' \
        "${PRE_UPGRADE_APPLICATION_SHA256}" \
        "$(basename "${PRE_UPGRADE_APPLICATION_ARCHIVE}")" \
        > "${checksum_path}"

    chmod 0640 \
        "${PRE_UPGRADE_APPLICATION_ARCHIVE}" \
        "${checksum_path}"

    calculated_checksum="$(
        sha256sum "${PRE_UPGRADE_APPLICATION_ARCHIVE}" |
            awk '{print $1}'
    )"

    if [[ "${calculated_checksum}" != "${PRE_UPGRADE_APPLICATION_SHA256}" ]]; then
        fail \
            "Pre-upgrade application archive checksum verification failed."
    fi

    printf \
        'Verified pre-upgrade application payload: %s\n' \
        "${PRE_UPGRADE_APPLICATION_ARCHIVE}"

    printf \
        'Pre-upgrade application SHA256: %s\n' \
        "${PRE_UPGRADE_APPLICATION_SHA256}"
}

write_upgrade_recovery_record() {
    local attempted_at

    if [[ "${MODE}" != "upgrade" ]]; then
        return
    fi

    if [[ -z "${PRE_UPGRADE_BACKUP_PATH}" ]]; then
        fail \
            "Cannot create upgrade recovery state because the verified pre-upgrade backup path is unavailable."
    fi

    mkdir -p "${UPGRADE_RECOVERY_DIRECTORY}"
    chmod 0750 "${UPGRADE_RECOVERY_DIRECTORY}"

    attempted_at="$(date -u --iso-8601=seconds)"

    UPGRADE_RECOVERY_RECORD="$(
        printf \
            '%s/upgrade-%s-to-%s.env' \
            "${UPGRADE_RECOVERY_DIRECTORY}" \
            "${INSTALLED_VERSION:-legacy}" \
            "${INCOMING_VERSION}"
    )"

    cat > "${UPGRADE_RECOVERY_RECORD}" <<EOF
CAREQUEUE_UPGRADE_RECOVERY_SCHEMA=1
CAREQUEUE_PREVIOUS_VERSION=${INSTALLED_VERSION:-unknown}
CAREQUEUE_INCOMING_VERSION=${INCOMING_VERSION}
CAREQUEUE_PRE_UPGRADE_BACKUP=${PRE_UPGRADE_BACKUP_PATH}
CAREQUEUE_PRE_UPGRADE_APPLICATION=${PRE_UPGRADE_APPLICATION_ARCHIVE}
CAREQUEUE_PRE_UPGRADE_APPLICATION_SHA256=${PRE_UPGRADE_APPLICATION_SHA256}
CAREQUEUE_INSTALLER_LOG=${LOG_PATH}
CAREQUEUE_UPGRADE_ATTEMPTED_AT=${attempted_at}
CAREQUEUE_UPGRADE_STATUS=pending
EOF

    chmod 0640 "${UPGRADE_RECOVERY_RECORD}"

    printf \
        'Upgrade recovery record created: %s\n' \
        "${UPGRADE_RECOVERY_RECORD}"
}

update_upgrade_recovery_status() {
    local status="$1"
    local temporary_record

    if [[ "${MODE}" != "upgrade" ]]; then
        return
    fi

    if [[ -z "${UPGRADE_RECOVERY_RECORD}" ]] \
        || [[ ! -f "${UPGRADE_RECOVERY_RECORD}" ]]; then
        return
    fi

    temporary_record="${UPGRADE_RECOVERY_RECORD}.tmp"

    awk \
        -v replacement_status="${status}" \
        '
        /^CAREQUEUE_UPGRADE_STATUS=/ {
            print "CAREQUEUE_UPGRADE_STATUS=" replacement_status
            next
        }
        {
            print
        }
        ' \
        "${UPGRADE_RECOVERY_RECORD}" \
        > "${temporary_record}"

    chmod 0640 "${temporary_record}"
    mv -f "${temporary_record}" "${UPGRADE_RECOVERY_RECORD}"
}

update_rollback_recovery_status() {
    local status="$1"
    local temporary_record

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ -z "${ROLLBACK_RECOVERY_RECORD}" ]] \
        || [[ ! -f "${ROLLBACK_RECOVERY_RECORD}" ]]; then
        return
    fi

    temporary_record="${ROLLBACK_RECOVERY_RECORD}.tmp"

    awk \
        -v replacement_status="${status}" \
        '
        /^CAREQUEUE_UPGRADE_STATUS=/ {
            print "CAREQUEUE_UPGRADE_STATUS=" replacement_status
            next
        }
        {
            print
        }
        ' \
        "${ROLLBACK_RECOVERY_RECORD}" \
        > "${temporary_record}"

    chmod 0640 "${temporary_record}"
    mv -f "${temporary_record}" "${ROLLBACK_RECOVERY_RECORD}"
}

restore_previous_install_state_version() {
    local temporary_state

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ -z "${ROLLBACK_PREVIOUS_VERSION}" ]] \
        || [[ "${ROLLBACK_PREVIOUS_VERSION}" == "unknown" ]]; then
        printf '%s\n' \
            "Previous CareQFlow version metadata is unavailable; installed version metadata was not changed."
        return
    fi

    if ! validate_version_string "${ROLLBACK_PREVIOUS_VERSION}"; then
        fail \
            "Cannot restore installed version metadata because the previous CareQFlow version is invalid: ${ROLLBACK_PREVIOUS_VERSION}"
    fi

    if [[ ! -f "${INSTALL_STATE_FILE}" ]]; then
        fail \
            "Cannot restore installed version metadata because the installation state file is missing: ${INSTALL_STATE_FILE}"
    fi

    temporary_state="${INSTALL_STATE_FILE}.tmp"

    awk \
        -v restored_version="${ROLLBACK_PREVIOUS_VERSION}" \
        '
        /^CAREQUEUE_INSTALLED_VERSION=/ {
            print "CAREQUEUE_INSTALLED_VERSION=" restored_version
            found = 1
            next
        }
        {
            print
        }
        END {
            if (!found) {
                print "CAREQUEUE_INSTALLED_VERSION=" restored_version
            }
        }
        ' \
        "${INSTALL_STATE_FILE}" \
        > "${temporary_state}"

    chmod 0640 "${temporary_state}"
    mv -f "${temporary_state}" "${INSTALL_STATE_FILE}"

    printf \
        'Installed CareQFlow version metadata restored to %s\n' \
        "${ROLLBACK_PREVIOUS_VERSION}"
}

cleanup_successful_rollback_staging() {
    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ -n "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}" ]] \
        && [[ -d "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}" ]]; then
        rm -rf "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}"
    fi

    if [[ -n "${FAILED_APPLICATION_STAGING_DIRECTORY}" ]] \
        && [[ -d "${FAILED_APPLICATION_STAGING_DIRECTORY}" ]]; then
        rm -rf "${FAILED_APPLICATION_STAGING_DIRECTORY}"
    fi

    ROLLBACK_APPLICATION_STAGING_DIRECTORY=""
    ROLLBACK_APPLICATION_STAGING_ROOT=""
    FAILED_APPLICATION_STAGING_DIRECTORY=""

    printf '%s\n' \
        "Temporary rollback application staging directories removed."
}

resolve_failed_upgrade_recovery_record() {
    local calculated_application_sha256
    local record_path
    local record_status

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ ! -d "${UPGRADE_RECOVERY_DIRECTORY}" ]]; then
        fail \
            "No CareQFlow upgrade recovery records are available."
    fi

    record_path="$(
        find "${UPGRADE_RECOVERY_DIRECTORY}" \
            -maxdepth 1 \
            -type f \
            -name 'upgrade-*.env' \
            -printf '%T@ %p\n' |
            sort -nr |
            cut -d' ' -f2- |
            while IFS= read -r candidate; do
                record_status="$(
                    read_env_value \
                        "${candidate}" \
                        "CAREQUEUE_UPGRADE_STATUS"
                )"

                if [[ "${record_status}" == "failed" ]]; then
                    printf '%s\n' "${candidate}"
                    break
                fi
            done
    )"

    if [[ -z "${record_path}" ]]; then
        fail \
            "No failed CareQFlow upgrade recovery record was found."
    fi

    ROLLBACK_RECOVERY_RECORD="${record_path}"

    ROLLBACK_PREVIOUS_VERSION="$(
        read_env_value \
            "${ROLLBACK_RECOVERY_RECORD}" \
            "CAREQUEUE_PREVIOUS_VERSION"
    )"

    ROLLBACK_INCOMING_VERSION="$(
        read_env_value \
            "${ROLLBACK_RECOVERY_RECORD}" \
            "CAREQUEUE_INCOMING_VERSION"
    )"

    ROLLBACK_BACKUP_PATH="$(
        read_env_value \
            "${ROLLBACK_RECOVERY_RECORD}" \
            "CAREQUEUE_PRE_UPGRADE_BACKUP"
    )"

    ROLLBACK_APPLICATION_ARCHIVE="$(
        read_env_value \
            "${ROLLBACK_RECOVERY_RECORD}" \
            "CAREQUEUE_PRE_UPGRADE_APPLICATION"
    )"

    ROLLBACK_APPLICATION_SHA256="$(
        read_env_value \
            "${ROLLBACK_RECOVERY_RECORD}" \
            "CAREQUEUE_PRE_UPGRADE_APPLICATION_SHA256"
    )"

    if [[ -z "${ROLLBACK_BACKUP_PATH}" ]]; then
        fail \
            "The failed upgrade recovery record does not contain a pre-upgrade backup path."
    fi

    if [[ ! -f "${ROLLBACK_BACKUP_PATH}" ]]; then
        fail \
            "The pre-upgrade rollback backup does not exist: ${ROLLBACK_BACKUP_PATH}"
    fi

    if [[ ! -s "${ROLLBACK_BACKUP_PATH}" ]]; then
        fail \
            "The pre-upgrade rollback backup is empty: ${ROLLBACK_BACKUP_PATH}"
    fi

    if [[ -z "${ROLLBACK_APPLICATION_ARCHIVE}" ]]; then
        fail \
            "The failed upgrade recovery record does not contain a pre-upgrade application archive."
    fi

    if [[ ! -f "${ROLLBACK_APPLICATION_ARCHIVE}" ]]; then
        fail \
            "The pre-upgrade application archive does not exist: ${ROLLBACK_APPLICATION_ARCHIVE}"
    fi

    if [[ ! -s "${ROLLBACK_APPLICATION_ARCHIVE}" ]]; then
        fail \
            "The pre-upgrade application archive is empty: ${ROLLBACK_APPLICATION_ARCHIVE}"
    fi

    if [[ ! "${ROLLBACK_APPLICATION_SHA256}" =~ ^[0-9a-f]{64}$ ]]; then
        fail \
            "The failed upgrade recovery record contains an invalid application archive checksum."
    fi

    calculated_application_sha256="$(
        sha256sum "${ROLLBACK_APPLICATION_ARCHIVE}" |
            awk '{print $1}'
    )"

    if [[ "${calculated_application_sha256}" != "${ROLLBACK_APPLICATION_SHA256}" ]]; then
        fail \
            "Pre-upgrade application archive checksum verification failed."
    fi

    printf \
        'Rollback recovery record: %s\n' \
        "${ROLLBACK_RECOVERY_RECORD}"

    printf \
        'Previous CareQFlow version: %s\n' \
        "${ROLLBACK_PREVIOUS_VERSION:-unknown}"

    printf \
        'Failed incoming version: %s\n' \
        "${ROLLBACK_INCOMING_VERSION:-unknown}"

    printf \
        'Pre-upgrade backup: %s\n' \
        "${ROLLBACK_BACKUP_PATH}"

    printf \
        'Pre-upgrade application: %s\n' \
        "${ROLLBACK_APPLICATION_ARCHIVE}"

    printf \
        'Verified application SHA256: %s\n' \
        "${ROLLBACK_APPLICATION_SHA256}"
}

stage_verified_rollback_application() {
    local staging_parent

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    staging_parent="${DATA_DIRECTORY}/recovery/application-staging"

    mkdir -p "${staging_parent}"
    chmod 0750 "${staging_parent}"

    ROLLBACK_APPLICATION_STAGING_DIRECTORY="$(
        mktemp \
            --directory \
            "${staging_parent}/rollback-application.XXXXXX"
    )"

    chmod 0750 "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}"

    printf '%s\n' \
        "Extracting verified pre-upgrade application payload..."

    if ! python3 - "${ROLLBACK_APPLICATION_ARCHIVE}" "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}" <<'PY'
from pathlib import Path, PurePosixPath
import shutil
import sys
import tarfile

archive, destination = Path(sys.argv[1]), Path(sys.argv[2])
allowed = {"backend", "frontend", "deployment", "LICENSE", "LICENSES"}
seen = set()
total_bytes = 0
with tarfile.open(archive, "r:gz") as payload:
    for member in payload:
        path = PurePosixPath(member.name)
        if (
            not path.parts or path.is_absolute() or ".." in path.parts
            or path.parts[0] not in allowed or "\\" in member.name
            or any(ord(char) < 32 for char in member.name)
            or path in seen or not (member.isdir() or member.isfile())
            or member.mode & 0o7000
        ):
            raise SystemExit("Unsafe rollback archive entry.")
        seen.add(path)
        total_bytes += member.size
        if len(seen) > 100_000 or total_bytes > 1024**3:
            raise SystemExit("Rollback archive exceeds safety limits.")
        target = destination.joinpath(*path.parts)
        if member.isdir():
            target.mkdir(parents=True, exist_ok=True)
            target.chmod(0o755)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            source = payload.extractfile(member)
            if source is None:
                raise SystemExit("Rollback archive entry has no content.")
            with source, target.open("xb") as output:
                shutil.copyfileobj(source, output)
            target.chmod(0o755 if member.mode & 0o111 else 0o644)
# Implicit parents can be created under a restrictive installer umask.
for directory in destination.rglob("*"):
    if directory.is_dir():
        directory.chmod(0o755)
PY
    then

        rm -rf "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}"
        ROLLBACK_APPLICATION_STAGING_DIRECTORY=""

        fail \
            "Unable to extract the verified pre-upgrade application archive."
    fi

    ROLLBACK_APPLICATION_STAGING_ROOT="${ROLLBACK_APPLICATION_STAGING_DIRECTORY}"

    if [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/backend" ]] \
        || [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/frontend" ]] \
        || [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/deployment" ]]; then

        rm -rf "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}"
        ROLLBACK_APPLICATION_STAGING_DIRECTORY=""
        ROLLBACK_APPLICATION_STAGING_ROOT=""

        fail \
            "The staged rollback application payload is missing required application directories."
    fi

    if [[ -e "${ROLLBACK_APPLICATION_STAGING_ROOT}/backend/.venv" ]]; then
        rm -rf "${ROLLBACK_APPLICATION_STAGING_DIRECTORY}"
        ROLLBACK_APPLICATION_STAGING_DIRECTORY=""
        ROLLBACK_APPLICATION_STAGING_ROOT=""

        fail \
            "The rollback application payload unexpectedly contains a Python virtual environment."
    fi

    if [[ -f "${CONFIG_DIRECTORY}/isolated-services-required" ]]; then
        local rollback_caddy_unit="${ROLLBACK_APPLICATION_STAGING_ROOT}/deployment/linux/systemd/carequeue-caddy.service"
        if [[ ! -f "${rollback_caddy_unit}" ]] \
            || ! grep -qx 'User=carequeue-caddy' "${rollback_caddy_unit}" \
            || ! grep -qx 'Group=carequeue-caddy' "${rollback_caddy_unit}"; then
            fail "Rollback would restore a shared service identity. Use a hardened recovery package."
        fi
        if ! grep -qx 'RuntimeDirectory=carequeue-caddy' "${rollback_caddy_unit}" \
            || ! grep -qx 'RuntimeDirectoryMode=0700' "${rollback_caddy_unit}"; then
            fail "Rollback would restore an incompatible Caddy administration endpoint. Use a hardened recovery package."
        fi
        local vendor="${ROLLBACK_APPLICATION_STAGING_ROOT}/deployment/linux/vendor"
        local expected actual
        [[ -x "${vendor}/caddy" && -f "${vendor}/sha256.txt" ]] \
            || fail "Rollback Caddy binary or checksum is missing."
        expected="$(<"${vendor}/sha256.txt")"
        expected="${expected%$'\r'}"
        actual="$(sha256sum -- "${vendor}/caddy")"
        actual="${actual%% *}"
        [[ "${expected}" =~ ^[[:xdigit:]]{64}$ && "${actual,,}" == "${expected,,}" ]] \
            || fail "Rollback Caddy binary checksum mismatch."
        chgrp carequeue "${ROLLBACK_APPLICATION_STAGING_ROOT}/backend"
        chmod 0750 "${ROLLBACK_APPLICATION_STAGING_ROOT}/backend"
    fi

    printf \
        'Validated staged rollback application: %s\n' \
        "${ROLLBACK_APPLICATION_STAGING_ROOT}"
}

preserve_failed_application_before_rollback() {
    local archive_name
    local calculated_checksum
    local checksum_path
    local -a application_archive_paths

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ ! -d "${INSTALL_DIRECTORY}/backend" ]] \
        || [[ ! -d "${INSTALL_DIRECTORY}/frontend" ]] \
        || [[ ! -d "${INSTALL_DIRECTORY}/deployment" ]]; then
        fail \
            "Cannot preserve the failed CareQFlow application because required application directories are missing."
    fi

    mkdir -p "${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}"
    chmod 0750 "${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}"

    archive_name="$(
        printf \
            'carequeue-failed-application-%s.tar.gz' \
            "${ROLLBACK_INCOMING_VERSION:-unknown}"
    )"
    
    FAILED_APPLICATION_ARCHIVE="${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}/${archive_name}"

    checksum_path="${FAILED_APPLICATION_ARCHIVE}.sha256"

    printf '%s\n' \
        "Preserving the failed application before rollback..."

    rm -f \
        "${FAILED_APPLICATION_ARCHIVE}" \
        "${checksum_path}"

    application_archive_paths=(
        backend
        frontend
        deployment
    )

    if [[ -f "${INSTALL_DIRECTORY}/LICENSE" ]]; then
        application_archive_paths+=(LICENSE)
    fi

    if [[ -d "${INSTALL_DIRECTORY}/LICENSES" ]]; then
        application_archive_paths+=(LICENSES)
    fi

    tar \
        --create \
        --gzip \
        --file "${FAILED_APPLICATION_ARCHIVE}" \
        --directory "${INSTALL_DIRECTORY}" \
        --exclude='backend/.venv' \
        "${application_archive_paths[@]}"

    if [[ ! -s "${FAILED_APPLICATION_ARCHIVE}" ]]; then
        fail \
            "The failed application archive was not created successfully."
    fi

    FAILED_APPLICATION_SHA256="$(
        sha256sum "${FAILED_APPLICATION_ARCHIVE}" |
            awk '{print $1}'
    )"

    if [[ ! "${FAILED_APPLICATION_SHA256}" =~ ^[0-9a-f]{64}$ ]]; then
        fail \
            "Unable to calculate the failed application archive checksum."
    fi

    printf '%s  %s\n' \
        "${FAILED_APPLICATION_SHA256}" \
        "$(basename "${FAILED_APPLICATION_ARCHIVE}")" \
        > "${checksum_path}"

    chmod 0640 \
        "${FAILED_APPLICATION_ARCHIVE}" \
        "${checksum_path}"

    calculated_checksum="$(
        sha256sum "${FAILED_APPLICATION_ARCHIVE}" |
            awk '{print $1}'
    )"

    if [[ "${calculated_checksum}" != "${FAILED_APPLICATION_SHA256}" ]]; then
        fail \
            "Failed application archive checksum verification failed."
    fi

    printf \
        'Verified failed application payload: %s\n' \
        "${FAILED_APPLICATION_ARCHIVE}"

    printf \
        'Failed application SHA256: %s\n' \
        "${FAILED_APPLICATION_SHA256}"
}

record_failed_application_for_rollback() {
    local temporary_record

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ -z "${ROLLBACK_RECOVERY_RECORD}" ]] \
        || [[ ! -f "${ROLLBACK_RECOVERY_RECORD}" ]]; then
        fail \
            "Cannot record the failed application because the rollback recovery record is unavailable."
    fi

    if [[ -z "${FAILED_APPLICATION_ARCHIVE}" ]] \
        || [[ -z "${FAILED_APPLICATION_SHA256}" ]]; then
        fail \
            "Cannot record the failed application because its verified archive metadata is unavailable."
    fi

    temporary_record="${ROLLBACK_RECOVERY_RECORD}.tmp"

    awk \
        -v archive_path="${FAILED_APPLICATION_ARCHIVE}" \
        -v archive_sha256="${FAILED_APPLICATION_SHA256}" \
        '
        BEGIN {
            wrote_archive = 0
            wrote_checksum = 0
        }
        /^CAREQUEUE_FAILED_APPLICATION=/ {
            print "CAREQUEUE_FAILED_APPLICATION=" archive_path
            wrote_archive = 1
            next
        }
        /^CAREQUEUE_FAILED_APPLICATION_SHA256=/ {
            print "CAREQUEUE_FAILED_APPLICATION_SHA256=" archive_sha256
            wrote_checksum = 1
            next
        }
        {
            print
        }
        END {
            if (!wrote_archive) {
                print "CAREQUEUE_FAILED_APPLICATION=" archive_path
            }

            if (!wrote_checksum) {
                print "CAREQUEUE_FAILED_APPLICATION_SHA256=" archive_sha256
            }
        }
        ' \
        "${ROLLBACK_RECOVERY_RECORD}" \
        > "${temporary_record}"

    chmod 0640 "${temporary_record}"
    mv -f "${temporary_record}" "${ROLLBACK_RECOVERY_RECORD}"
}

restore_failed_application_after_swap_failure() {
    local restore_failed

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ -z "${FAILED_APPLICATION_STAGING_DIRECTORY}" ]] \
        || [[ ! -d "${FAILED_APPLICATION_STAGING_DIRECTORY}" ]]; then
        return 1
    fi

    restore_failed=false

    printf '%s\n' \
        "Restoring the failed application after rollback replacement failure..."

    rm -rf \
        "${INSTALL_DIRECTORY}/LICENSE" \
        "${INSTALL_DIRECTORY}/LICENSES" \
        "${INSTALL_DIRECTORY}/backend" \
        "${INSTALL_DIRECTORY}/frontend" \
        "${INSTALL_DIRECTORY}/deployment"

    if [[ -f "${FAILED_APPLICATION_STAGING_DIRECTORY}/LICENSE" ]]; then
        if ! mv \
            "${FAILED_APPLICATION_STAGING_DIRECTORY}/LICENSE" \
            "${INSTALL_DIRECTORY}/LICENSE"; then
            restore_failed=true
        fi
    fi

    if [[ -d "${FAILED_APPLICATION_STAGING_DIRECTORY}/LICENSES" ]]; then
        if ! mv \
            "${FAILED_APPLICATION_STAGING_DIRECTORY}/LICENSES" \
            "${INSTALL_DIRECTORY}/LICENSES"; then
            restore_failed=true
        fi
    fi

    if ! mv \
        "${FAILED_APPLICATION_STAGING_DIRECTORY}/backend" \
        "${INSTALL_DIRECTORY}/backend"; then
        restore_failed=true
    fi

    if ! mv \
        "${FAILED_APPLICATION_STAGING_DIRECTORY}/frontend" \
        "${INSTALL_DIRECTORY}/frontend"; then
        restore_failed=true
    fi

    if ! mv \
        "${FAILED_APPLICATION_STAGING_DIRECTORY}/deployment" \
        "${INSTALL_DIRECTORY}/deployment"; then
        restore_failed=true
    fi

    if command -v restorecon >/dev/null 2>&1; then
        restorecon -RF "${INSTALL_DIRECTORY}"
    fi

    if [[ "${restore_failed}" == "true" ]]; then
        return 1
    fi

    update_rollback_recovery_status "rollback_application_restored"

    printf '%s\n' \
        "Failed application restored after rollback replacement failure."

    printf '%s\n' \
        "Upgrade recovery status: rollback_application_restored"

    printf '%s\n' \
        "CareQFlow services remain stopped pending administrator review."

    return 0
}

replace_failed_application_with_rollback_payload() {
    local backend_directory
    local virtual_environment

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    if [[ -z "${ROLLBACK_APPLICATION_STAGING_ROOT}" ]] \
        || [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}" ]]; then
        fail \
            "Cannot restore the previous CareQFlow application because the staged rollback payload is unavailable."
    fi

    if [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/backend" ]] \
        || [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/frontend" ]] \
        || [[ ! -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/deployment" ]]; then
        fail \
            "Cannot restore the previous CareQFlow application because the staged rollback payload is incomplete."
    fi

    printf '%s\n' \
        "Stopping CareQFlow services before application rollback..."

    if ! systemctl stop carequeue-backup.timer carequeue-backup.service; then
        fail "CareQFlow rollback could not stop the scheduled backup service."
    fi

    if ! systemctl stop carequeue-api.service; then
        fail \
            "CareQFlow rollback could not stop carequeue-api.service before application replacement."
    fi

    if ! systemctl stop carequeue-caddy.service; then
        fail \
            "CareQFlow rollback could not stop carequeue-caddy.service before application replacement."
    fi

    FAILED_APPLICATION_STAGING_DIRECTORY="$(
        mktemp \
            --directory \
            "${DATA_DIRECTORY}/recovery/application-staging/failed-application.XXXXXX"
    )"

    printf '%s\n' \
        "Moving the failed application aside before restoring the previous release..."

    if [[ -f "${INSTALL_DIRECTORY}/LICENSE" ]]; then
        mv \
            "${INSTALL_DIRECTORY}/LICENSE" \
            "${FAILED_APPLICATION_STAGING_DIRECTORY}/LICENSE"
    fi

    if [[ -d "${INSTALL_DIRECTORY}/LICENSES" ]]; then
        mv \
            "${INSTALL_DIRECTORY}/LICENSES" \
            "${FAILED_APPLICATION_STAGING_DIRECTORY}/LICENSES"
    fi

    mv \
        "${INSTALL_DIRECTORY}/backend" \
        "${FAILED_APPLICATION_STAGING_DIRECTORY}/backend"

    mv \
        "${INSTALL_DIRECTORY}/frontend" \
        "${FAILED_APPLICATION_STAGING_DIRECTORY}/frontend"

    mv \
        "${INSTALL_DIRECTORY}/deployment" \
        "${FAILED_APPLICATION_STAGING_DIRECTORY}/deployment"

    rm -rf \
        "${INSTALL_DIRECTORY}/LICENSE" \
        "${INSTALL_DIRECTORY}/LICENSES"

    if [[ -f "${ROLLBACK_APPLICATION_STAGING_ROOT}/LICENSE" ]]; then
        cp -a --no-preserve=context \
            "${ROLLBACK_APPLICATION_STAGING_ROOT}/LICENSE" \
            "${INSTALL_DIRECTORY}/LICENSE"
    fi

    if [[ -d "${ROLLBACK_APPLICATION_STAGING_ROOT}/LICENSES" ]]; then
        cp -a --no-preserve=context \
            "${ROLLBACK_APPLICATION_STAGING_ROOT}/LICENSES" \
            "${INSTALL_DIRECTORY}/LICENSES"
    fi

    printf '%s\n' \
        "Restoring the previous CareQFlow application payload..."

    if ! cp -a --no-preserve=context \
        "${ROLLBACK_APPLICATION_STAGING_ROOT}/backend" \
        "${INSTALL_DIRECTORY}/backend"; then

        if ! restore_failed_application_after_swap_failure; then
            fail \
                "Failed to restore the previous CareQFlow backend, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
        fi

        fail \
            "Failed to restore the previous CareQFlow backend. The failed application was restored and CareQFlow services remain stopped."
    fi

    if ! cp -a --no-preserve=context \
        "${ROLLBACK_APPLICATION_STAGING_ROOT}/frontend" \
        "${INSTALL_DIRECTORY}/frontend"; then

        if ! restore_failed_application_after_swap_failure; then
            fail \
                "Failed to restore the previous CareQFlow frontend, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
        fi

        fail \
            "Failed to restore the previous CareQFlow frontend. The failed application was restored and CareQFlow services remain stopped."
    fi

    if ! cp -a --no-preserve=context \
        "${ROLLBACK_APPLICATION_STAGING_ROOT}/deployment" \
        "${INSTALL_DIRECTORY}/deployment"; then

        if ! restore_failed_application_after_swap_failure; then
            fail \
                "Failed to restore the previous CareQFlow deployment files, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
        fi

        fail \
            "Failed to restore the previous CareQFlow deployment files. The failed application was restored and CareQFlow services remain stopped."
    fi

    if command -v restorecon >/dev/null 2>&1; then
        restorecon -RF "${INSTALL_DIRECTORY}"
    fi

    backend_directory="${INSTALL_DIRECTORY}/backend"
    virtual_environment="${backend_directory}/.venv"

    printf '%s\n' \
        "Rebuilding the previous CareQFlow Python environment..."

    if ! python3 -m venv "${virtual_environment}"; then
    if ! restore_failed_application_after_swap_failure; then
        fail \
            "Failed to rebuild the previous CareQFlow Python environment, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
    fi

    fail \
        "Failed to rebuild the previous CareQFlow Python environment. The failed application was restored and CareQFlow services remain stopped."
fi

    if ! "${virtual_environment}/bin/python" \
        -m pip install \
        --upgrade \
        pip \
        setuptools \
        wheel; then

        if ! restore_failed_application_after_swap_failure; then
            fail \
                "Failed to prepare the previous CareQFlow Python environment, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
        fi

        fail \
            "Failed to prepare the previous CareQFlow Python environment. The failed application was restored and CareQFlow services remain stopped."
    fi

    if ! "${virtual_environment}/bin/python" \
        -m pip install \
        --requirement "${backend_directory}/requirements.txt"; then

        if ! restore_failed_application_after_swap_failure; then
            fail \
                "Failed to install the previous CareQFlow backend dependencies, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
        fi

        fail \
            "Failed to install the previous CareQFlow backend dependencies. The failed application was restored and CareQFlow services remain stopped."
    fi

    if ! (
        cd "${backend_directory}"

        "${virtual_environment}/bin/python" \
            -c 'import authstatus_api.main'
    ); then
        if ! restore_failed_application_after_swap_failure; then
            fail \
                "The restored CareQFlow backend failed validation, and automatic restoration of the failed application also failed. CareQFlow services remain stopped."
        fi

        fail \
            "The restored CareQFlow backend failed validation. The failed application was restored and CareQFlow services remain stopped."
    fi

    # The installer umask is restrictive; the API still needs read/execute access.
    if [[ -f "${CONFIG_DIRECTORY}/isolated-services-required" ]]; then
        chown -R root:carequeue "${virtual_environment}"
        chmod -R g+rX,go-w "${virtual_environment}"
    else
        chmod -R a+rX,go-w "${virtual_environment}"
    fi

    printf '%s\n' \
        "Previous CareQFlow application payload restored successfully."
}

restore_rollback_service_definitions() {
    local systemd_directory

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    systemd_directory="${INSTALL_DIRECTORY}/deployment/linux/systemd"

    if [[ ! -d "${systemd_directory}" ]]; then
        fail \
            "The restored CareQFlow application does not contain Linux systemd definitions."
    fi

    install \
        -o root \
        -g root \
        -m 0644 \
        "${systemd_directory}/carequeue-api.service" \
        "/etc/systemd/system/carequeue-api.service"

    install \
        -o root \
        -g root \
        -m 0644 \
        "${systemd_directory}/carequeue-backup.service" \
        "/etc/systemd/system/carequeue-backup.service"

    install \
        -o root \
        -g root \
        -m 0644 \
        "${systemd_directory}/carequeue-backup.timer" \
        "/etc/systemd/system/carequeue-backup.timer"

    install \
        -o root \
        -g root \
        -m 0644 \
        "${systemd_directory}/carequeue-caddy.service" \
        "/etc/systemd/system/carequeue-caddy.service"

    systemctl daemon-reload

    printf '%s\n' \
        "Previous CareQFlow systemd service definitions restored."
}

prepare_failed_upgrade_rollback() {
    local restore_script

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    restore_script="${INSTALL_DIRECTORY}/backend/scripts/restore_encrypted_backup.py"

    if [[ ! -f "${restore_script}" ]]; then
        fail \
            "CareQFlow rollback requires the installed restore script: ${restore_script}"
    fi

    printf 'Staging the verified pre-upgrade database backup for recovery...\n'

    if ! systemd-run \
        --wait --pipe --collect \
        --uid=carequeue --gid=carequeue \
        --property=UMask=0077 \
        --property=NoNewPrivileges=yes \
        --property="EnvironmentFile=${CONFIG_DIRECTORY}/carequeue.env" \
        --working-directory="${INSTALL_DIRECTORY}/backend" \
        "${INSTALL_DIRECTORY}/backend/.venv/bin/python" \
        "${restore_script}" \
        "${ROLLBACK_BACKUP_PATH}" \
        --restore-directory "${DATA_DIRECTORY}/restores"; then
        fail \
            "CareQFlow rollback preparation failed while staging the pre-upgrade backup."
    fi

    update_rollback_recovery_status "rollback_staged"

    printf '%s\n' \
        "Rollback database preparation completed."

    printf '%s\n' \
        "Upgrade recovery status: rollback_staged"

    printf '%s\n' \
        "The active database has not been replaced."

    printf '%s\n' \
        "Complete recovery activation using the staged CareQFlow recovery workflow."
}

validate_post_rollback_services() {
    local service_name

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    for service_name in \
        carequeue-api.service \
        carequeue-caddy.service \
        carequeue-backup.timer; do

        if ! systemctl is-active --quiet "${service_name}"; then
            fail \
                "CareQFlow rollback service validation failed because ${service_name} is not active."
        fi
    done

    printf '%s\n' \
        "CareQFlow rollback service validation passed."
}

validate_post_rollback_health() {
    local application_origin
    local attempt

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    application_origin="$(
        read_env_value \
            "${INSTALL_STATE_FILE}" \
            "CAREQUEUE_APPLICATION_ORIGIN"
    )"

    if [[ -z "${application_origin}" ]]; then
        application_origin="https://careqflow.local"
    fi

    printf '%s\n' \
        "Validating CareQFlow health after rollback..."

    for attempt in $(seq 1 30); do
        if curl \
            --fail \
            --silent \
            --show-error \
            --insecure \
            "${application_origin}/api/health" \
            >/dev/null 2>&1 \
            && curl \
                --fail \
                --silent \
                --show-error \
                --insecure \
                "${application_origin}/api/health/ready" \
                >/dev/null 2>&1; then

            printf '%s\n' \
                "CareQFlow health and readiness checks passed after rollback."

            return
        fi

        if (( attempt < 30 )); then
            sleep 1
        fi
    done

    fail \
        "CareQFlow did not pass health and readiness checks after rollback. Recovery remains activated, but rollback was not marked complete."
}

activate_failed_upgrade_rollback() {
    local activation_script

    if [[ "${MODE}" != "rollback" ]]; then
        return
    fi

    activation_script="${INSTALL_DIRECTORY}/backend/scripts/activate_staged_recovery.py"

    if [[ ! -f "${activation_script}" ]]; then
        fail \
            "CareQFlow rollback requires the installed recovery activation script: ${activation_script}"
    fi

    if [[ ! -x "${INSTALL_DIRECTORY}/backend/.venv/bin/python" ]]; then
        fail \
            "CareQFlow rollback requires the installed Python environment."
    fi

    printf '%s\n' \
        "Stopping the CareQFlow API before rollback activation..."

    if ! systemctl stop carequeue-api.service; then
        fail \
            "CareQFlow rollback could not stop carequeue-api.service."
    fi

    printf '%s\n' \
        "Activating the staged pre-upgrade database..."

    if ! systemd-run \
        --wait \
        --pipe \
        --collect \
        --uid=carequeue --gid=carequeue \
        --property=UMask=0077 \
        --property=NoNewPrivileges=yes \
        --property="EnvironmentFile=${CONFIG_DIRECTORY}/carequeue.env" \
        --working-directory="${INSTALL_DIRECTORY}/backend" \
        "${INSTALL_DIRECTORY}/backend/.venv/bin/python" \
        "${activation_script}" \
        --service-name carequeue-api.service \
        --database-path "${DATA_DIRECTORY}/data/auth_tracker.sqlcipher.db" \
        --backup-directory "${BACKUP_DIRECTORY}" \
        --restore-directory "${DATA_DIRECTORY}/restores"; then

        printf '%s\n' \
            "Rollback activation did not complete successfully."

        printf '%s\n' \
            "CareQFlow API remains stopped for safety."

        fail \
            "Review the recovery output before attempting another recovery operation."
    fi

    update_rollback_recovery_status "rollback_activated"

    printf '%s\n' \
        "Rollback database activation completed."

    printf '%s\n' \
        "Starting the CareQFlow API..."

    if ! systemctl start carequeue-api.service; then
        fail \
            "Rollback activation completed, but carequeue-api.service could not be started."
    fi

    printf '%s\n' \
        "Starting the CareQFlow HTTPS service..."

    if ! systemctl start carequeue-caddy.service; then
        fail \
            "Rollback activation completed, but carequeue-caddy.service could not be started."
    fi

    printf '%s\n' \
        "Restoring the CareQFlow backup schedule..."

    if ! systemctl enable --now carequeue-backup.timer; then
        fail \
            "Rollback activation completed, but carequeue-backup.timer could not be restored."
    fi

    validate_post_rollback_services
    validate_post_rollback_health

    restore_previous_install_state_version
    update_rollback_recovery_status "rollback_completed"
    cleanup_successful_rollback_staging

    printf '%s\n' \
        "CareQFlow services started after rollback activation."

    printf '%s\n' \
        "Upgrade recovery status: rollback_completed"
}

prepare_privileged_recovery_storage() {
    local directory unsafe

    case "${MODE}" in
        upgrade|repair|rollback) ;;
        *) return ;;
    esac

    # Seal each parent before touching the next level. Never follow legacy links.
    for directory in "${DATA_DIRECTORY}" "${DATA_DIRECTORY}/recovery"; do
        [[ ! -L "${directory}" ]] || fail "Unsafe recovery directory: ${directory}"
        if [[ "${directory}" == "${DATA_DIRECTORY}" ]]; then
            install -d -o root -g root -m 0711 "${directory}"
        else
            install -d -o root -g root -m 0700 "${directory}"
        fi
    done
    for directory in "${UPGRADE_RECOVERY_DIRECTORY}" "${UPGRADE_APPLICATION_RECOVERY_DIRECTORY}"; do
        [[ ! -L "${directory}" ]] || fail "Unsafe recovery directory: ${directory}"
        install -d -o root -g root -m 0700 "${directory}"
        unsafe="$(find "${directory}" -mindepth 1 -maxdepth 1 \
            \( ! -type f -o ! -uid 0 -o -perm /022 -o -links +1 \) -print -quit)"
        [[ -z "${unsafe}" ]] || fail "Untrusted existing recovery metadata or archive; preserve it for administrator review."
    done
    directory="${DATA_DIRECTORY}/recovery/application-staging"
    [[ ! -L "${directory}" ]] || fail "Unsafe recovery staging directory."
    install -d -o root -g root -m 0700 "${directory}"
}

prepare_logging() {
    local installer_log_directory
    local timestamp

    installer_log_directory="${LOG_DIRECTORY}/installer"

    [[ ! -L "${LOG_DIRECTORY}" ]] || fail "Unsafe installer log directory."
    install -d -o root -g root -m 0700 "${LOG_DIRECTORY}"
    [[ ! -L "${installer_log_directory}" ]] || fail "Unsafe installer log directory."
    install -d -o root -g root -m 0700 "${installer_log_directory}"

    timestamp="$(date -u '+%Y%m%d-%H%M%S')"
    LOG_PATH="$(mktemp "${installer_log_directory}/CareQFlow-${MODE}-${timestamp}-XXXXXX.log")"
    chmod 0600 "${LOG_PATH}"

    exec > >(tee -a "${LOG_PATH}") 2>&1
}

print_header() {
    printf 'CareQFlow Linux Installer\n'
    printf 'Mode: %s\n' "${MODE}"
    printf 'Started UTC: %s\n' "$(date -u --iso-8601=seconds)"
    printf 'Install directory: %s\n' "${INSTALL_DIRECTORY}"
    printf 'Data directory: %s\n' "${DATA_DIRECTORY}"
    printf 'Configuration directory: %s\n' "${CONFIG_DIRECTORY}"
    printf 'Log: %s\n\n' "${LOG_PATH}"
}

run_install_operation() {
    if [[ ! -f "${INSTALL_SCRIPT}" ]]; then
        fail "CareQFlow production install script was not found: ${INSTALL_SCRIPT}"
    fi

    printf 'Network mode: %s\n' "${RESOLVED_NETWORK_MODE}"
    printf 'Application origin: %s\n' "${RESOLVED_APPLICATION_ORIGIN}"

    NETWORK_MODE="${RESOLVED_NETWORK_MODE}" \
    APPLICATION_ORIGIN="${RESOLVED_APPLICATION_ORIGIN}" \
        bash "${INSTALL_SCRIPT}"
}

run_uninstall_operation() {
    if [[ ! -f "${UNINSTALL_SCRIPT}" ]]; then
        fail "CareQFlow production uninstall script was not found: ${UNINSTALL_SCRIPT}"
    fi

    bash "${UNINSTALL_SCRIPT}"
}

run_initial_admin_setup() {
    local admin_setup_script

    admin_setup_script="${INSTALL_DIRECTORY}/deployment/linux/CareQFlow-AdminSetup.sh"

    if [[ ! -f "${admin_setup_script}" ]]; then
        fail "CareQFlow admin setup script was not installed."
    fi

    APPLICATION_ORIGIN="${RESOLVED_APPLICATION_ORIGIN}" \
        bash "${admin_setup_script}"
}

main() {
    require_root
    normalize_mode
    parse_network_options "$@"
    normalize_requested_network_mode
    validate_mode
    resolve_network_configuration
    validate_upgrade_version
    require_license_acceptance
    prepare_privileged_recovery_storage
    resolve_failed_upgrade_recovery_record
    prepare_logging
    print_header
    create_verified_pre_upgrade_backup
    create_verified_pre_upgrade_application_archive
    write_upgrade_recovery_record

    case "${MODE}" in
        install)
            run_install_operation
            run_initial_admin_setup
            ;;

        upgrade)
            printf 'Upgrading CareQFlow while preserving configuration and data...\n'

            if run_install_operation; then
                update_upgrade_recovery_status "completed"
            else
                update_upgrade_recovery_status "failed"

                fail \
                    "CareQFlow upgrade failed. Recovery information was preserved at: " \
                    "${UPGRADE_RECOVERY_RECORD}"
            fi
            ;;

        repair)
            printf 'Repairing CareQFlow while preserving configuration and data...\n'
            run_install_operation
            ;;

        rollback)
            printf 'Preparing CareQFlow rollback from the latest failed upgrade...\n'
            stage_verified_rollback_application
            preserve_failed_application_before_rollback
            record_failed_application_for_rollback
            replace_failed_application_with_rollback_payload
            restore_rollback_service_definitions
            prepare_failed_upgrade_rollback
            activate_failed_upgrade_rollback
            ;;

        uninstall)
            run_uninstall_operation
            ;;
    esac

    printf '\n'
    printf 'CareQFlow %s completed successfully.\n' "${MODE}"
    printf 'Completed UTC: %s\n' "$(date -u --iso-8601=seconds)"
    printf 'Log: %s\n' "${LOG_PATH}"
}

main "$@"