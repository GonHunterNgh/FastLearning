#!/usr/bin/env bash
# Exit immediately if a command exits with a non-zero status
set -o errexit

echo "📦 1. Installing frontend dependencies and building assets..."
npm install --prefix frontend
npm run build --prefix frontend

echo "🐍 2. Installing backend Python dependencies..."
pip install --no-cache-dir -r backend/requirements.txt

echo "🌐 3. Installing Playwright Chromium for automated scraper..."
playwright install chromium --with-deps || playwright install chromium

echo "✅ Build completed successfully!"
