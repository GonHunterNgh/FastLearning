#!/bin/bash
# QuizFast Launcher Script
# Full-stack runner: FastAPI + React/Vite

# Clean up background jobs on exit
trap 'kill $(jobs -p) 2>/dev/null' EXIT

PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$PROJECT_ROOT"

echo "⚡ Khởi động QuizFast & OpenCode Zen..."
echo "=========================================================="

# Check Python virtualenv
if [ ! -d "backend/venv" ]; then
    echo "📦 Đang tạo virtualenv cho backend..."
    python3 -m venv backend/venv
    backend/venv/bin/pip install -r backend/requirements.txt
fi

# Check Node modules
if [ ! -d "frontend/node_modules" ]; then
    echo "📦 Đang cài đặt thư viện frontend..."
    cd frontend && npm install && cd ..
fi

# Trap to kill both processes on exit
cleanup() {
    echo ""
    echo "🛑 Đang tắt hệ thống..."
    kill $(jobs -p) 2>/dev/null || true
    exit 0
}
trap cleanup SIGINT SIGTERM

echo "🚀 [1/2] Đang khởi động Backend FastAPI (Cổng 8000)..."
backend/venv/bin/uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!

# Wait for backend to be ready
sleep 1.5

echo "✨ [2/2] Đang khởi động Frontend Vite (Cổng 5173)..."
cd frontend
npm run dev -- --host 127.0.0.1 --port 5173 &
FRONTEND_PID=$!
cd ..

echo "=========================================================="
echo "🎉 Ứng dụng đã sẵn sàng!"
echo "👉 Truy cập ngay: http://localhost:5173"
echo "👉 Backend Docs: http://localhost:8000/docs"
echo "👉 Nhấn Ctrl+C để dừng ứng dụng."
echo "=========================================================="

wait
