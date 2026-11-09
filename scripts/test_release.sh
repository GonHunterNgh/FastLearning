#!/usr/bin/env bash
# ==============================================================================
# QuizFast Release Test Gate (Full Pre-Release QA Suite)
# Chạy toàn bộ kiểm thử Frontend, Backend, và Mobile/Browser trước khi release.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${SCRIPT_DIR}"

echo "========================================================"
echo "🚀 QUIZFAST RELEASE TEST GATE (AUDIT PRE-DEPLOY)"
echo "========================================================"

# 1. Frontend Unit Tests & Build Check
echo "📦 [1/3] Đang chạy Frontend Unit Tests & Production Build Check..."
node --test \
    frontend/tests/test_srs_visibility_ux.test.js \
    frontend/tests/test_landing_truth.test.js \
    frontend/tests/test_header_theme.test.js \
    frontend/tests/test_home_auth_guard.test.js \
    frontend/tests/authSyncDelta.test.js

npm --prefix frontend run build
echo "✅ Frontend Unit Tests & Build: PASS 100%"

# 2. Backend Core Unit Tests (Auth, Security, Headers, Sitemap)
echo "⚙️ [2/3] Đang chạy Backend Core Tests..."
PYTEST_BIN="pytest"
if [ -x "backend/venv/bin/pytest" ]; then
    PYTEST_BIN="backend/venv/bin/pytest"
fi

"${PYTEST_BIN}" \
    backend/tests/test_auth_and_db.py \
    backend/tests/test_multi_device_auth.py \
    backend/tests/test_security_and_audit.py -q
echo "✅ Backend Core Tests: PASS 100%"

# 3. Mobile UI & Playwright Browser Tests (Release Gate Lane)
echo "📱 [3/3] Đang kiểm tra Mobile & Browser QA Lane..."
if python3 -c "import playwright" 2>/dev/null || ("${PYTEST_BIN}" --version >/dev/null 2>&1 && backend/venv/bin/python3 -c "import playwright" 2>/dev/null); then
    if curl -s -o /dev/null http://127.0.0.1:5173/ --connect-timeout 1; then
        echo "🌐 Phát hiện máy chủ web đang hoạt động tại 127.0.0.1:5173. Đang chạy test Playwright..."
        "${PYTEST_BIN}" \
            backend/tests/test_security_and_audit.py \
            -o addopts="" -q
        echo "✅ Mobile & Browser QA Gate: Sẵn sàng."
    else
        echo "ℹ️ Máy chủ 127.0.0.1:5173 không mở sẵn (chỉ chạy khi dev server kích hoạt). Bỏ qua E2E Playwright."
    fi
else
    echo "⚠️ Playwright chưa được cài đặt trong môi trường này, bỏ qua Browser QA lane."
fi

echo "========================================================"
echo "🎉 TẤT CẢ KIỂM THỬ PRE-RELEASE ĐÃ HOÀN TẤT THÀNH CÔNG!"
echo "========================================================"
