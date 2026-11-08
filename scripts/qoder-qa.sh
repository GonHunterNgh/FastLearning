#!/usr/bin/env bash
# scripts/qoder-qa.sh
# Bridge between Antigravity and Qoder CLI (Free tier model + Max Thinking/Reasoning)

set -e

# Ensure PATH includes local bin where qodercli is installed
export PATH="$HOME/.local/bin:$HOME/.qoder/bin/qodercli:$PATH"

if ! command -v qodercli &> /dev/null; then
  echo "Error: qodercli not found in PATH or ~/.local/bin" >&2
  exit 1
fi

# Default to Auto (Qoder Free router) and highest reasoning/thinking
MODEL="Auto"
REASONING_EFFORT="ultracode"
THINKING="adaptive"
PROMPT=""
SYSTEM_RULES=""

# Load rules from .qoder/rules.md if exists
WORKSPACE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$WORKSPACE_ROOT/.qoder/rules.md" ]; then
  SYSTEM_RULES="$(cat "$WORKSPACE_ROOT/.qoder/rules.md")"
fi

# Parse arguments
while [[ $# -gt 0 ]]; do
  case "$1" in
    -m|--model)
      MODEL="$2"
      shift 2
      ;;
    --reasoning-effort)
      REASONING_EFFORT="$2"
      shift 2
      ;;
    --thinking)
      THINKING="$2"
      shift 2
      ;;
    *)
      if [ -z "$PROMPT" ]; then
        PROMPT="$1"
      else
        PROMPT="$PROMPT $1"
      fi
      shift
      ;;
  esac
done

if [ -z "$PROMPT" ]; then
  echo "Usage: ./scripts/qoder-qa.sh [-m <model>] [--reasoning-effort <level>] '<prompt>'"
  echo "Default: model=Auto (Free), reasoning-effort=ultracode (max), thinking=adaptive"
  exit 1
fi

CMD=(qodercli -p --model "$MODEL" --thinking "$THINKING" --reasoning-effort "$REASONING_EFFORT")

if [ -n "$SYSTEM_RULES" ]; then
  CMD+=(--system-prompt "$SYSTEM_RULES")
fi

CMD+=("$PROMPT")

"${CMD[@]}"
