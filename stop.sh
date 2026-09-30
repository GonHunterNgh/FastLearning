#!/bin/bash
# ==============================================================================
# Quizlet Azure TTS - Stop Shortcut (Kills Backend & Frontend cleanly)
# ==============================================================================

echo "🛑 Đang tắt toàn bộ tiến trình Backend và Frontend..."

PIDS=$(lsof -ti:8000,5173 2>/dev/null || true)
if [ -n "$PIDS" ]; then
    echo "$PIDS" | xargs kill -9 2>/dev/null || true
fi

pkill -f "uvicorn backend.main:app" 2>/dev/null || true
pkill -f "vite" 2>/dev/null || true

echo "✅ Đã giải phóng hoàn toàn port 8000 và 5173!"
echo "💤 Hệ thống đã tắt."
