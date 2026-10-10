#!/usr/bin/env bash
# Quick CLI to run Local QA Tester (LM Studio Mellum 2.1 Thinking Model)
set -e

SCRIPT_PATH="$HOME/.gemini/config/skills/opencode-tester/scripts/lmstudio_tester.py"

if [ ! -f "$SCRIPT_PATH" ]; then
    echo "❌ Error: Tester script not found at $SCRIPT_PATH"
    exit 1
fi

python3 "$SCRIPT_PATH" "$@"
