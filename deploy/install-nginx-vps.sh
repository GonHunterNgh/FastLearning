#!/usr/bin/env bash
# ==============================================================================
# Script tự động cấu hình Nginx X-Accel-Redirect & HTTPS trên VPS (Mục 16 & 35)
# Tự động sao lưu, kiểm tra cú pháp và rollback an toàn nếu gặp lỗi.
# Chạy script này trên VPS bằng quyền root hoặc sudo:
#   sudo bash deploy/install-nginx-vps.sh
# Kiểm tra chỉ đọc (read-only) cấu hình Nginx đang active:
#   bash deploy/install-nginx-vps.sh --verify
# ==============================================================================

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CACHE_AUDIO_DIR="${REPO_DIR}/cache/audio"
FRONTEND_ASSETS_DIR="${REPO_DIR}/frontend/dist/assets"

# Các đường dẫn đích (có thể ghi đè qua biến môi trường để test không cần root)
# Mặc định ghi vào quizfast-nntz (vhost chính quizfast.nntz.tech), tránh ghi đè vhost phụ quizfast (<VPS_IP>)
NGINX_CONF_SRC="${SCRIPT_DIR}/nginx/quizfast.conf"
NGINX_CONF_DEST="${NGINX_CONF_DEST:-/etc/nginx/sites-available/quizfast-nntz}"
NGINX_SITE_NAME="${NGINX_SITE_NAME:-$(basename "${NGINX_CONF_DEST}")}"
NGINX_SITES_ENABLED="${NGINX_SITES_ENABLED:-/etc/nginx/sites-enabled}"
NGINX_SNIPPETS_DIR="${NGINX_SNIPPETS_DIR:-/etc/nginx/snippets}"
NGINX_CONFD_DIR="${NGINX_CONFD_DIR:-/etc/nginx/conf.d}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"
NGINX_BIN="${NGINX_BIN:-nginx}"

SSL_CERT_PATH="${SSL_CERT_PATH:-/etc/letsencrypt/live/quizfast.nntz.tech/fullchain.pem}"
SSL_KEY_PATH="${SSL_KEY_PATH:-/etc/letsencrypt/live/quizfast.nntz.tech/privkey.pem}"

verify_nginx_config() {
    local target_conf=""
    local enabled_conf="${NGINX_SITES_ENABLED}/${NGINX_SITE_NAME}"

    if [ -e "${enabled_conf}" ]; then
        target_conf="${enabled_conf}"
    elif [ -L "${enabled_conf}" ]; then
        echo "❌ Symlink ${enabled_conf} trỏ tới file không tồn tại." >&2
        return 1
    elif [ -f "${NGINX_CONF_DEST}" ]; then
        target_conf="${NGINX_CONF_DEST}"
    else
        echo "❌ Không tìm thấy cấu hình Nginx active tại ${enabled_conf} hoặc ${NGINX_CONF_DEST}." >&2
        return 1
    fi

    local failed=0
    if ! grep -Eq '^[[:space:]]*proxy_set_header[[:space:]]+CF-Connecting-IP[[:space:]]+"";' "${target_conf}"; then
        echo "❌ Thiếu directive chống spoof: proxy_set_header CF-Connecting-IP \"\"; trong ${target_conf}" >&2
        failed=1
    fi

    # Phát hiện xung đột server_name với các vhost khác đang bật trong sites-enabled
    local target_domains=""
    target_domains="$(grep -Eo '^[[:space:]]*server_name[[:space:]]+[^;]+;' "${target_conf}" | sed -E 's/^[[:space:]]*server_name[[:space:]]+//;s/;$//' | tr -s '[:space:]' '\n' | grep -vE '^(_|\*|$)' | sort -u || true)"
    if [ -n "${target_domains}" ] && [ -d "${NGINX_SITES_ENABLED}" ]; then
        local other_vhost=""
        for other_vhost in "${NGINX_SITES_ENABLED}"/*; do
            [ -e "${other_vhost}" ] || continue
            local other_base=""
            other_base="$(basename "${other_vhost}")"
            [ "${other_base}" = "${NGINX_SITE_NAME}" ] && continue
            case "${other_base}" in *.bak.*) continue ;; esac
            local dom=""
            for dom in ${target_domains}; do
                if grep -Eq "^[[:space:]]*server_name[[:space:]]+([^;]*[[:space:]])?${dom//./\\.}([[:space:]]|;)" "${other_vhost}"; then
                    echo "❌ Xung đột server_name '${dom}': đã tồn tại ở ${other_vhost} và ${target_conf}" >&2
                    failed=1
                fi
            done
        done
    fi

    local include_line=""
    include_line="$(grep -Em1 '^[[:space:]]*include[[:space:]]+.*cloudflare-real-ip\.conf;' "${target_conf}" || true)"
    if [ -z "${include_line}" ]; then
        echo "❌ Thiếu include snippet cloudflare-real-ip.conf trong ${target_conf}" >&2
        failed=1
    else
        local inc_path=""
        inc_path="$(printf '%s\n' "${include_line}" | sed -E 's/^[[:space:]]*include[[:space:]]+([^;]+);.*/\1/' | xargs)"
        if [ ! -f "${inc_path}" ]; then
            if [ "${inc_path#/etc/nginx/}" = "${inc_path}" ] || [ -d "/etc/nginx" ] || [ "$(id -u)" -eq 0 ]; then
                echo "❌ Snippet cloudflare-real-ip.conf được include nhưng không tồn tại tại ${inc_path}" >&2
                failed=1
            else
                echo "ℹ️ Bỏ qua kiểm tra file snippet '${inc_path}' vì máy hiện tại không có /etc/nginx."
            fi
        fi
    fi

    if [ "$(id -u)" -eq 0 ] || [ "${NGINX_BIN}" != "nginx" ]; then
        local nginx_t_out=""
        if ! nginx_t_out="$("${NGINX_BIN}" -t 2>&1)"; then
            printf '%s\n' "${nginx_t_out}" >&2
            echo "❌ Kiểm tra cú pháp Nginx (${NGINX_BIN} -t) thất bại." >&2
            failed=1
        elif printf '%s\n' "${nginx_t_out}" | grep -qi "conflicting server name"; then
            printf '%s\n' "${nginx_t_out}" >&2
            echo "❌ Nginx cảnh báo trùng server_name (conflicting server name)!" >&2
            failed=1
        fi
    else
        echo "ℹ️ Bỏ qua '${NGINX_BIN} -t' vì đang chạy --verify không có quyền root."
    fi

    if [ "${failed}" -ne 0 ]; then
        return 1
    fi

    echo "✅ Xác minh Nginx hợp lệ (${target_conf}): có CF-Connecting-IP strip và cloudflare-real-ip.conf."
    return 0
}

if [ "${1:-}" = "--verify" ]; then
    if verify_nginx_config; then
        exit 0
    else
        exit 1
    fi
elif [ "$#" -gt 0 ]; then
    echo "Usage: bash deploy/install-nginx-vps.sh [--verify]" >&2
    exit 2
fi

HAVE_BACKUP=0
BACKUP_PATH=""
HAVE_DEFAULT_BACKUP=0
DEFAULT_BACKUP_PATH=""
ROLLBACK_DONE=0

rollback() {
    if [ "$ROLLBACK_DONE" -eq 1 ]; then
        return 0
    fi
    ROLLBACK_DONE=1
    echo "⚠️ Bắt đầu rollback cấu hình Nginx..."

    if [ "$HAVE_BACKUP" -eq 1 ] && [ -f "$BACKUP_PATH" ]; then
        cp -f "$BACKUP_PATH" "$NGINX_CONF_DEST"
        echo "↩️ Đã khôi phục file vhost cũ từ: $BACKUP_PATH"
        "${NGINX_BIN}" -t 2>/dev/null || true
        "${SYSTEMCTL}" reload nginx 2>/dev/null || true
    else
        echo "🧹 Cài đặt mới thất bại: dọn dẹp file cấu hình chưa hoàn tất..."
        rm -f "$NGINX_CONF_DEST"
        rm -f "${NGINX_SITES_ENABLED}/${NGINX_SITE_NAME}"
    fi

    # Khôi phục default site nếu đã bị tạm gỡ
    if [ "$HAVE_DEFAULT_BACKUP" -eq 1 ] && [ -e "$DEFAULT_BACKUP_PATH" ]; then
        cp -P "$DEFAULT_BACKUP_PATH" "${NGINX_SITES_ENABLED}/default" 2>/dev/null || true
        rm -f "$DEFAULT_BACKUP_PATH"
        echo "↩️ Đã khôi phục default site Nginx."
    fi
}

trap 'rc=$?; if [ $rc -ne 0 ]; then rollback; exit $rc; fi' EXIT

echo "=================================================="
echo "🚀 QuizFast VPS Nginx Auto-Configuration (HTTPS + Zero-CPU)"
echo "=================================================="
echo "📁 Thư mục dự án: ${REPO_DIR}"
echo "📁 Thư mục cache audio: ${CACHE_AUDIO_DIR}"

# 1. Đảm bảo thư mục cache tồn tại và cấp quyền đọc cho Nginx
mkdir -p "${CACHE_AUDIO_DIR}"
chmod -R 755 "${CACHE_AUDIO_DIR}" 2>/dev/null || true

# 2. Kiểm tra template nguồn
if [ ! -f "${NGINX_CONF_SRC}" ]; then
    echo "❌ Không tìm thấy file template: ${NGINX_CONF_SRC}"
    exit 10
fi

# 3. Sao lưu cấu hình cũ nếu đã tồn tại
mkdir -p "$(dirname "${NGINX_CONF_DEST}")"
if [ -f "${NGINX_CONF_DEST}" ]; then
    BACKUP_PATH="${NGINX_CONF_DEST}.bak.$(date +%Y%m%d_%H%M%S)"
    echo "💾 Đang sao lưu cấu hình Nginx cũ sang: ${BACKUP_PATH}"
    cp -f "${NGINX_CONF_DEST}" "${BACKUP_PATH}"
    HAVE_BACKUP=1
fi

# 4. Sao chép và cài đặt các snippets bổ trợ (Cloudflare Real-IP & WebSocket Map)
mkdir -p "${NGINX_SNIPPETS_DIR}" 2>/dev/null || true
mkdir -p "${NGINX_CONFD_DIR}" 2>/dev/null || true

if [ -f "${SCRIPT_DIR}/nginx/snippets/cloudflare-real-ip.conf" ]; then
    echo "🛡️ Cài đặt Cloudflare Real-IP snippet..."
    cp -f "${SCRIPT_DIR}/nginx/snippets/cloudflare-real-ip.conf" "${NGINX_SNIPPETS_DIR}/"
fi

if [ -f "${SCRIPT_DIR}/nginx/snippets/websocket-map.conf" ]; then
    echo "🔌 Cài đặt WebSocket map snippet..."
    cp -f "${SCRIPT_DIR}/nginx/snippets/websocket-map.conf" "${NGINX_SNIPPETS_DIR}/"
    cp -f "${SCRIPT_DIR}/nginx/snippets/websocket-map.conf" "${NGINX_CONFD_DIR}/quizfast-websocket.conf"
fi

# 5. Tạo file cấu hình vhost với đường dẫn thực tế của máy chủ
echo "⚙️ Đang render cấu hình vào ${NGINX_CONF_DEST}..."
sed \
    -e "s|/var/www/FastLearning/cache/audio/|${CACHE_AUDIO_DIR}/|g" \
    -e "s|/var/www/FastLearning/frontend/dist/assets/|${FRONTEND_ASSETS_DIR}/|g" \
    -e "s|/etc/nginx/snippets/|${NGINX_SNIPPETS_DIR}/|g" \
    -e "s|/etc/letsencrypt/live/quizfast.nntz.tech/fullchain.pem|${SSL_CERT_PATH}|g" \
    -e "s|/etc/letsencrypt/live/quizfast.nntz.tech/privkey.pem|${SSL_KEY_PATH}|g" \
    "${NGINX_CONF_SRC}" > "${NGINX_CONF_DEST}"

# 6. Kích hoạt site trong sites-enabled
mkdir -p "${NGINX_SITES_ENABLED}"
ln -sf "${NGINX_CONF_DEST}" "${NGINX_SITES_ENABLED}/${NGINX_SITE_NAME}"

# Gỡ bỏ site default nếu có xung đột port 80 (tạm sao lưu để restore nếu rollback)
if [ -f "${NGINX_SITES_ENABLED}/default" ] || [ -L "${NGINX_SITES_ENABLED}/default" ]; then
    DEFAULT_BACKUP_PATH="${NGINX_SITES_ENABLED}/default.bak.$(date +%Y%m%d_%H%M%S)"
    cp -P "${NGINX_SITES_ENABLED}/default" "${DEFAULT_BACKUP_PATH}" 2>/dev/null || true
    HAVE_DEFAULT_BACKUP=1
    echo "ℹ️ Tạm gỡ bỏ default site Nginx để tránh xung đột..."
    rm -f "${NGINX_SITES_ENABLED}/default"
fi

# 7. Kiểm tra cú pháp Nginx
echo "🔍 Kiểm tra cú pháp Nginx..."
if ! "${NGINX_BIN}" -t; then
    echo "❌ Cú pháp Nginx không hợp lệ!"
    rollback
    exit 11
fi

# 8. Reload Nginx
echo "🔄 Reload Nginx service..."
if ! "${SYSTEMCTL}" reload nginx 2>/dev/null && ! "${SYSTEMCTL}" restart nginx 2>/dev/null; then
    echo "❌ Không thể reload hoặc restart Nginx!"
    rollback
    exit 12
fi

# 9. Xác minh cấu hình active sau khi reload (Mục 6)
echo "🔎 Xác minh cấu hình Nginx active..."
if ! verify_nginx_config; then
    echo "❌ Xác minh cấu hình Nginx active thất bại!"
    rollback
    exit 13
fi

# Hủy trap rollback khi đã hoàn tất thành công và dọn dẹp backup tạm của default site
trap - EXIT
if [ "$HAVE_DEFAULT_BACKUP" -eq 1 ] && [ -e "$DEFAULT_BACKUP_PATH" ]; then
    rm -f "$DEFAULT_BACKUP_PATH"
fi

echo "=================================================="
echo "✅ CẤU HÌNH NGINX HOÀN TẤT VÀ AN TOÀN 100%!"
echo "👉 HTTPS (Port 443) & HTTP (Port 80 redirect) sẵn sàng."
echo "👉 Header X-Accel-Support: true đã được kích hoạt."
echo "👉 Zero-CPU Audio Serving sẵn sàng tại /internal-cache/audio/."
echo "👉 Real IP Cloudflare & chống IP spoofing (Mục 6) đã kích hoạt."
echo "=================================================="
