#!/usr/bin/env bash
# Sync shared/linguistics.js -> extension/src/linguistics.js (MV3 requires files inside extension/)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp "$ROOT/shared/linguistics.js" "$ROOT/extension/src/linguistics.js"
echo "Synced shared/linguistics.js -> extension/src/linguistics.js"
