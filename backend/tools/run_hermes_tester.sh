#!/usr/bin/env bash
# Quick CLI to run Hermes QA Tester
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python3 "$SCRIPT_DIR/hermes_tester.py" "$@"
