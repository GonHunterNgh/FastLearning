#!/usr/bin/env bash
# ==============================================================================
# Cài đặt Cron tự động check CI/CD & triển khai bản mới cho QuizFast trên VPS.
# Cách dùng trên VPS:
#   sudo bash deploy/install-vps-cron.sh
# Tùy chọn:
#   bash deploy/install-vps-cron.sh --verify       # Kiểm tra cấu hình cron
#   bash deploy/install-vps-cron.sh --no-run-now   # Chỉ cài cron, không chạy ngay
# ==============================================================================

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

APP_DIR="${APP_DIR:-${REPO_DIR}}"
CRON_FILE="${CRON_FILE:-/etc/cron.d/quizfast-auto-deploy}"
CRON_SCHEDULE="${CRON_SCHEDULE:-*/5 * * * *}"
CRON_USER="${CRON_USER:-root}"
LOG_FILE="${LOG_FILE:-/var/log/quizfast-auto-deploy.log}"
WORKER_SCRIPT="${APP_DIR}/deploy/vps-auto-deploy.sh"

RUN_NOW=1
VERIFY_ONLY=0

for arg in "$@"; do
    case "${arg}" in
        --verify)
            VERIFY_ONLY=1
            ;;
        --no-run-now)
            RUN_NOW=0
            ;;
        *)
            echo "Usage: bash deploy/install-vps-cron.sh [--verify] [--no-run-now]" >&2
            exit 2
            ;;
    esac
done

verify_cron() {
    local failed=0
    if [ ! -f "${CRON_FILE}" ]; then
        echo "❌ Không tìm thấy cron file tại ${CRON_FILE}" >&2
        failed=1
    elif ! grep -q "vps-auto-deploy.sh" "${CRON_FILE}"; then
        echo "❌ Cron file ${CRON_FILE} không trỏ tới vps-auto-deploy.sh" >&2
        failed=1
    fi

    if [ ! -x "${WORKER_SCRIPT}" ]; then
        echo "❌ Script ${WORKER_SCRIPT} không tồn tại hoặc chưa có quyền thực thi (+x)" >&2
        failed=1
    fi

    if [ "${failed}" -ne 0 ]; then
        return 1
    fi
    echo "✅ Cron tự động triển khai QuizFast hợp lệ (${CRON_FILE} -> ${WORKER_SCRIPT})."
    return 0
}

if [ "${VERIFY_ONLY}" -eq 1 ]; then
    verify_cron
    exit $?
fi

if [ ! -f "${WORKER_SCRIPT}" ]; then
    echo "❌ Không tìm thấy ${WORKER_SCRIPT}" >&2
    exit 1
fi

chmod +x "${WORKER_SCRIPT}"
mkdir -p "$(dirname "${CRON_FILE}")"

cat > "${CRON_FILE}" <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

${CRON_SCHEDULE} ${CRON_USER} APP_DIR="${APP_DIR}" /usr/bin/env bash "${WORKER_SCRIPT}" >> "${LOG_FILE}" 2>&1
EOF

chmod 0644 "${CRON_FILE}"

echo "✅ Đã cài cron tự động check CI/CD tại ${CRON_FILE} (lịch: ${CRON_SCHEDULE})."
verify_cron

if [ "${RUN_NOW}" -eq 1 ]; then
    echo "🚀 Kích hoạt kiểm tra & triển khai ngay bản mới nhất từ origin/main..."
    APP_DIR="${APP_DIR}" bash "${WORKER_SCRIPT}"
fi
