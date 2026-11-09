#!/usr/bin/env bash
# scripts/cron_daily_sync.sh
# Script wrapper chạy định kỳ mỗi ngày qua Crontab

set -e
REPO_DIR="/Users/nguyenthoai/opencode/test"
PYTHON_BIN="/opt/anaconda3/bin/python3"
LOG_FILE="$REPO_DIR/docs/CODEMAPS/cron_exec.log"

cd "$REPO_DIR"

echo "=== [$(date '+%Y-%m-%d %H:%M:%S')] Bắt đầu chạy Cron cập nhật cấu trúc dự án ===" >> "$LOG_FILE"

# 1. Chạy cập nhật Codemaps & ARCHITECTURE.md
$PYTHON_BIN "$REPO_DIR/scripts/update_project_structure.py" >> "$LOG_FILE" 2>&1

# 2. Kiểm tra xem có thay đổi trong git không
CHANGES=$(git status -s "$REPO_DIR/ARCHITECTURE.md" "$REPO_DIR/docs/CODEMAPS" 2>/dev/null || true)

if [ -n "$CHANGES" ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Phát hiện thay đổi trong cấu trúc dự án:" >> "$LOG_FILE"
    echo "$CHANGES" >> "$LOG_FILE"
    
    # Tự động đồng bộ lại CodeGraph nếu daemon đang hoạt động
    if [ -x "/Users/nguyenthoai/.local/bin/codegraph" ]; then
        /Users/nguyenthoai/.local/bin/codegraph status >> "$LOG_FILE" 2>&1 || true
    fi
else
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Không có thay đổi nào về cấu trúc file." >> "$LOG_FILE"
fi

echo "=== [$(date '+%Y-%m-%d %H:%M:%S')] Cron hoàn tất ===" >> "$LOG_FILE"

