#!/usr/bin/env bash
# ==============================================================================
# QuizFast CI-Gated VPS Auto-Deploy Cron Worker
# Checks origin/main for new commits, verifies GitHub Actions CI passed before
# deploying, builds frontend + .gz pre-compression, syncs Python deps, restarts
# quizfast.service, validates /api/health, and auto-rolls back on failure.
# ==============================================================================

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

APP_DIR="${APP_DIR:-/opt/quizfast/app}"
if [ ! -d "${APP_DIR}/.git" ] && [ -d "${DEFAULT_APP_DIR}/.git" ]; then
    APP_DIR="${DEFAULT_APP_DIR}"
fi

BRANCH="${BRANCH:-main}"
GITHUB_REPO="${GITHUB_REPO:-NguyenThoaizippro/FastLearning}"
GITHUB_API_URL="${GITHUB_API_URL:-https://api.github.com}"
VENV_PIP="${VENV_PIP:-/opt/quizfast/venv/bin/pip}"
SERVICE_NAME="${SERVICE_NAME:-quizfast}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"
CURL_BIN="${CURL_BIN:-curl}"
NPM_BIN="${NPM_BIN:-npm}"
PYTHON_BIN="${PYTHON_BIN:-python3}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8000/api/health}"
HEALTH_RETRIES="${HEALTH_RETRIES:-15}"
HEALTH_SLEEP_SEC="${HEALTH_SLEEP_SEC:-1}"
LOCK_FILE="${LOCK_FILE:-/tmp/quizfast-auto-deploy.lock}"

FORCE_RUN=0
if [ "${1:-}" = "--force" ]; then
    FORCE_RUN=1
fi

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

LOCK_DIR=""
cleanup_lock() {
    if [ -n "${LOCK_DIR}" ] && [ -d "${LOCK_DIR}" ]; then
        rm -rf "${LOCK_DIR}"
    fi
}

acquire_lock() {
    if command -v flock >/dev/null 2>&1; then
        exec 9>"${LOCK_FILE}"
        if ! flock -n 9; then
            exit 0
        fi
    else
        LOCK_DIR="${LOCK_FILE}.dir"
        if ! mkdir "${LOCK_DIR}" 2>/dev/null; then
            if [ -f "${LOCK_DIR}/pid" ]; then
                local existing_pid=""
                existing_pid="$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)"
                if [ -n "${existing_pid}" ] && kill -0 "${existing_pid}" 2>/dev/null; then
                    exit 0
                fi
            fi
            rm -rf "${LOCK_DIR}"
            mkdir "${LOCK_DIR}" 2>/dev/null || exit 0
        fi
        printf '%s\n' "$$" > "${LOCK_DIR}/pid"
        trap cleanup_lock EXIT
    fi
}

check_ci_status() {
    local sha="$1"
    local url="${GITHUB_API_URL}/repos/${GITHUB_REPO}/commits/${sha}/check-runs?per_page=100"
    local -a curl_args=(-fsSL --max-time 15 -H "Accept: application/vnd.github+json")
    if [ -n "${GITHUB_TOKEN:-}" ]; then
        curl_args+=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
    fi

    local payload=""
    if ! payload="$("${CURL_BIN}" "${curl_args[@]}" "${url}" 2>/dev/null)"; then
        echo "API_ERROR"
        return 0
    fi

    printf '%s' "${payload}" | "${PYTHON_BIN}" -c '
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    print("API_ERROR")
    sys.exit(0)
runs = data.get("check_runs") or []
ci_runs = [r for r in runs if r.get("name") == "Pre-Deploy Build & Test"]
if not ci_runs or any(r.get("status") != "completed" for r in ci_runs):
    print("PENDING")
    sys.exit(0)
if any(r.get("conclusion") == "success" for r in ci_runs):
    print("SUCCESS")
else:
    print("FAILED")
'
}

restart_service() {
    if [ "$(id -u)" -eq 0 ]; then
        "${SYSTEMCTL}" restart "${SERVICE_NAME}"
    else
        sudo -n "${SYSTEMCTL}" restart "${SERVICE_NAME}" 2>/dev/null || "${SYSTEMCTL}" restart "${SERVICE_NAME}"
    fi
}

run_build_and_restart() {
    if [ -x "${VENV_PIP}" ] && [ -f "${APP_DIR}/backend/requirements.txt" ]; then
        "${VENV_PIP}" install -q -r "${APP_DIR}/backend/requirements.txt" || return 1
    fi
    "${NPM_BIN}" ci --prefix "${APP_DIR}/frontend" || return 1
    "${NPM_BIN}" run build --prefix "${APP_DIR}/frontend" || return 1
    if command -v gzip >/dev/null 2>&1 && [ -d "${APP_DIR}/frontend/dist" ]; then
        find "${APP_DIR}/frontend/dist" -type f -name '*.gz' -delete || return 1
        find "${APP_DIR}/frontend/dist" -type f \
            \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' -o -name '*.json' \) \
            -exec gzip -kf -9 {} + || return 1
    fi
    restart_service || return 1
}

wait_healthy() {
    local attempt=1
    while [ "${attempt}" -le "${HEALTH_RETRIES}" ]; do
        if "${CURL_BIN}" -fsSL --max-time 3 "${HEALTH_URL}" 2>/dev/null | grep -q '"healthy"'; then
            return 0
        fi
        if [ "${attempt}" -lt "${HEALTH_RETRIES}" ] && [ "${HEALTH_SLEEP_SEC}" != "0" ]; then
            sleep "${HEALTH_SLEEP_SEC}"
        fi
        attempt=$((attempt + 1))
    done
    return 1
}

acquire_lock

if [ ! -d "${APP_DIR}/.git" ]; then
    log "❌ Không tìm thấy Git repo tại ${APP_DIR}" >&2
    exit 1
fi

git -C "${APP_DIR}" fetch origin "${BRANCH}" --quiet

LOCAL_SHA="$(git -C "${APP_DIR}" rev-parse HEAD)"
REMOTE_SHA="$(git -C "${APP_DIR}" rev-parse "origin/${BRANCH}")"
DEPLOY_MARKER="${APP_DIR}/.git/quizfast-deployed-sha"
DEPLOYED_SHA="$(cat "${DEPLOY_MARKER}" 2>/dev/null || echo "")"

if [ "${LOCAL_SHA}" = "${REMOTE_SHA}" ] && [ "${DEPLOYED_SHA}" = "${REMOTE_SHA}" ] && [ "${FORCE_RUN}" -ne 1 ]; then
    exit 0
fi

CI_STATE="$(check_ci_status "${REMOTE_SHA}")"
case "${CI_STATE}" in
    SUCCESS)
        log "🚀 Phát hiện bản mới ${REMOTE_SHA:0:7} đã PASS CI/CD (hiện tại: ${LOCAL_SHA:0:7}). Bắt đầu triển khai..."
        ;;
    PENDING)
        log "⏳ Bản mới ${REMOTE_SHA:0:7} đang chạy CI/CD; chờ lượt cron kế tiếp."
        exit 0
        ;;
    FAILED)
        log "❌ Bản mới ${REMOTE_SHA:0:7} FAIL CI/CD; từ chối deploy để bảo vệ production."
        exit 0
        ;;
    *)
        log "⚠️ Không truy vấn được trạng thái CI cho ${REMOTE_SHA:0:7}; thử lại ở lượt cron kế tiếp."
        exit 0
        ;;
esac

PREV_SHA="${LOCAL_SHA}"
git -C "${APP_DIR}" checkout -B "${BRANCH}" "${REMOTE_SHA}" --quiet

if ! run_build_and_restart || ! wait_healthy; then
    log "❌ Deploy ${REMOTE_SHA:0:7} thất bại, tự động rollback về ${PREV_SHA:0:7}..." >&2
    git -C "${APP_DIR}" checkout -B "${BRANCH}" "${PREV_SHA}" --quiet
    if run_build_and_restart && wait_healthy; then
        printf '%s\n' "${PREV_SHA}" > "${DEPLOY_MARKER}"
    else
        rm -f "${DEPLOY_MARKER}"
    fi
    exit 1
fi

printf '%s\n' "${REMOTE_SHA}" > "${DEPLOY_MARKER}"
log "✅ Auto-deployed verified SHA ${REMOTE_SHA:0:7} successfully!"
