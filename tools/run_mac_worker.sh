#!/bin/bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON_EXEC="$HOME/mlx-worker-venv/bin/python"

if [ ! -f "$PYTHON_EXEC" ]; then
    echo "❌ Khong tim thay Python tai $PYTHON_EXEC"
    echo "Vui long khoi tao venv theo huong dan: uv venv ~/mlx-worker-venv --python 3.11"
    exit 1
fi

echo "🚀 Khoi chay OmniVoice MLX Mac Worker..."
echo "Thuc thi bang: $PYTHON_EXEC"
exec "$PYTHON_EXEC" "$DIR/tools/mac_worker.py" "$@"
