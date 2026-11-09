#!/usr/bin/env bash
# ==============================================================================
# Script tự động cấu hình Nginx X-Accel-Redirect trên VPS (Mục 16)
# Chạy script này trên VPS bằng quyền root hoặc sudo:
#   sudo bash deploy/install-nginx-vps.sh
# ==============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CACHE_AUDIO_DIR="${REPO_DIR}/cache/audio"

echo "=================================================="
echo "🚀 QuizFast VPS Nginx Auto-Configuration"
echo "=================================================="
echo "📁 Thư mục dự án: ${REPO_DIR}"
echo "📁 Thư mục cache audio: ${CACHE_AUDIO_DIR}"

# 1. Đảm bảo thư mục cache tồn tại và cấp quyền đọc cho Nginx
mkdir -p "${CACHE_AUDIO_DIR}"
chmod -R 755 "${CACHE_AUDIO_DIR}"

# 2. Tạo file cấu hình Nginx với đường dẫn tuyệt đối thực tế của máy chủ
NGINX_CONF_SRC="${SCRIPT_DIR}/nginx/quizfast.conf"
NGINX_CONF_DEST="/etc/nginx/sites-available/quizfast"

if [ ! -f "${NGINX_CONF_SRC}" ]; then
    echo "❌ Không tìm thấy file template: ${NGINX_CONF_SRC}"
    exit 1
fi

echo "⚙️ Đang sao chép và cập nhật đường dẫn vào ${NGINX_CONF_DEST}..."
sed "s|/var/www/FastLearning/cache/audio/|${CACHE_AUDIO_DIR}/|g" "${NGINX_CONF_SRC}" > "${NGINX_CONF_DEST}"

# 3. Kích hoạt site trong sites-enabled
mkdir -p /etc/nginx/sites-enabled
ln -sf "${NGINX_CONF_DEST}" /etc/nginx/sites-enabled/quizfast

# Gỡ bỏ site default nếu có xung đột port 80
if [ -f /etc/nginx/sites-enabled/default ]; then
    echo "ℹ️ Gỡ bỏ default site Nginx để tránh xung đột..."
    rm -f /etc/nginx/sites-enabled/default
fi

# 4. Kiểm tra cú pháp Nginx
echo "🔍 Kiểm tra cú pháp Nginx..."
nginx -t

# 5. Reload Nginx
echo "🔄 Reload Nginx service..."
systemctl reload nginx || systemctl restart nginx

echo "=================================================="
echo "✅ CẤU HÌNH NGINX X-ACCEL-REDIRECT HOÀN TẤT!"
echo "👉 Header X-Accel-Support: true đã được kích hoạt."
echo "👉 Zero-CPU Audio Serving sẵn sàng tại /internal-cache/audio/."
echo "=================================================="
