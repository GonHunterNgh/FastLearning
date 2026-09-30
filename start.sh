#!/bin/bash
# ==============================================================================
# Quizlet Azure TTS - Start Shortcut (Runs Backend & Frontend in Background)
# ==============================================================================

set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

mkdir -p "$PROJECT_ROOT/logs"

# 1. Clean up existing processes on ports 8000 and 5173 if running
EXISTING_PIDS=$(lsof -ti:8000,5173 2>/dev/null || true)
if [ -n "$EXISTING_PIDS" ]; then
    echo "⚠️  Phát hiện tiến trình đang chiếm port 8000 hoặc 5173, đang giải phóng..."
    echo "$EXISTING_PIDS" | xargs kill -9 2>/dev/null || true
    sleep 1
fi

echo "🚀 Đang khởi động Backend FastAPI (Port 8000)..."
nohup "$PROJECT_ROOT/backend/venv/bin/uvicorn" main:app --app-dir "$PROJECT_ROOT/backend" --host 127.0.0.1 --port 8000 > "$PROJECT_ROOT/logs/backend.log" 2>&1 &
BACKEND_PID=$!

echo "⚡ Đang khởi động Frontend Vite (Port 5173)..."
(cd "$PROJECT_ROOT/frontend" && CI=true nohup "$PROJECT_ROOT/frontend/node_modules/.bin/vite" --host 0.0.0.0 --port 5173 > "$PROJECT_ROOT/logs/frontend.log" 2>&1 &)
FRONTEND_PID=$!

# Wait for both services to be responsive (max 6 seconds)
for i in {1..6}; do
    if lsof -ti:8000 >/dev/null 2>&1 && lsof -ti:5173 >/dev/null 2>&1; then
        break
    fi
    sleep 1
done

echo ""
echo "=========================================================="
echo "🎉 HỆ THỐNG QUIZLET AZURE TTS ĐÃ KHỞI CHẠY THÀNH CÔNG!"
echo "=========================================================="
echo "🌐 Giao diện Web:   http://localhost:5173"
echo "🔌 API Backend:     http://localhost:8000"
echo "📖 Swagger Docs:    http://localhost:8000/docs"
echo "📄 File Log:        logs/backend.log | logs/frontend.log"
echo "🛑 Dừng toàn bộ:    ./stop.sh"
echo "=========================================================="
