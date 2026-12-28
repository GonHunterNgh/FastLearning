#!/usr/bin/env bash
# ==============================================================================
# QuizFast VPS Kokoro-82M TTS + Sequential Pre-gen Worker Installer
# Hỗ trợ Oracle Cloud ARM64 (aarch64) & x86_64 — 0đ Azure, 0 RAM/CPU user
# Usage: sudo bash /opt/quizfast/app/deploy/install-kokoro-vps.sh [--with-vietnamese]
# ==============================================================================
set -euo pipefail

INSTALL_KOKORO_VI="${INSTALL_KOKORO_VI:-0}"
for arg in "$@"; do
  if [ "$arg" = "--with-vietnamese" ]; then
    INSTALL_KOKORO_VI="1"
  fi
done

APP_DIR="${APP_DIR:-/opt/quizfast/app}"
BACKEND_DIR="$APP_DIR/backend"
if [ -z "${VENV_DIR:-}" ]; then
  if [ -x "/opt/quizfast/venv/bin/python" ]; then
    VENV_DIR="/opt/quizfast/venv"
  else
    VENV_DIR="$BACKEND_DIR/venv"
  fi
fi
MODEL_DIR="/opt/quizfast/models"
if [ -z "${SERVICE_USER:-}" ]; then
  SERVICE_USER="$(awk -F= '/^User=/{gsub(/^[ \t]+|[ \t]+$/, "", $2); print $2; exit}' /etc/systemd/system/quizfast.service 2>/dev/null || true)"
fi
SERVICE_USER="${SERVICE_USER:-ubuntu}"
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  echo "❌ System user '$SERVICE_USER' does not exist." >&2
  exit 1
fi
if [ -z "${QUIZFAST_ENV_FILE:-}" ]; then
  QUIZFAST_ENV_FILE="$(awk -F= '/^EnvironmentFile=/{gsub(/^-/, "", $2); gsub(/^[ \t]+|[ \t]+$/, "", $2); print $2; exit}' /etc/systemd/system/quizfast.service 2>/dev/null || true)"
fi
QUIZFAST_ENV_FILE="${QUIZFAST_ENV_FILE:-$BACKEND_DIR/.env}"

echo "=================================================="
echo "🔊 QuizFast Server-Side Kokoro-82M TTS Installer"
echo "=================================================="
echo "🖥️  Arch: $(uname -m) | CPUs: $(nproc) | RAM: $(free -h | awk '/^Mem:/{print $2}')"

# 1. System dependencies (espeak-ng for phonemization, ffmpeg for compact 64kbps MP3)
echo "📦 Installing espeak-ng & ffmpeg..."
apt-get update -qq
apt-get install -y -qq espeak-ng ffmpeg curl

# 2. Install kokoro-onnx + numpy inside backend venv
echo "🐍 Installing kokoro-onnx into $VENV_DIR..."
"$VENV_DIR/bin/pip" install --quiet --upgrade kokoro-onnx numpy

# 3. Download Kokoro v1.0 INT8 ONNX (~88MB) + voices-v1.0.bin (~27MB)
mkdir -p "$MODEL_DIR"
MODEL_FILE="$MODEL_DIR/kokoro-v1.0.int8.onnx"
VOICES_FILE="$MODEL_DIR/voices-v1.0.bin"

if [ ! -s "$MODEL_FILE" ]; then
  echo "⬇️  Downloading kokoro-v1.0.int8.onnx..."
  curl -fL "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx" -o "$MODEL_FILE.tmp"
  mv "$MODEL_FILE.tmp" "$MODEL_FILE"
fi

if [ ! -s "$VOICES_FILE" ]; then
  echo "⬇️  Downloading voices-v1.0.bin..."
  curl -fL "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin" -o "$VOICES_FILE.tmp"
  mv "$VOICES_FILE.tmp" "$VOICES_FILE"
fi

# 3B. Optional Kokoro-Vietnamese ONNX for Hands-Free Vietnamese meaning playback (lazy-loaded & idle-unloaded)
VI_MODEL_DIR="$MODEL_DIR/kokoro-vi"
VI_MODEL_FILE="$VI_MODEL_DIR/kokoro_vi.onnx"
VI_VOICES_FILE="$VI_MODEL_DIR/voices.bin"
if [ "$INSTALL_KOKORO_VI" = "1" ]; then
  echo "🇻🇳 Installing Kokoro-Vietnamese ONNX (contextboxai/Kokoro-Vietnamese)..."
  mkdir -p "$VI_MODEL_DIR"
  "$VENV_DIR/bin/pip" install --quiet --upgrade vig2p "git+https://github.com/iamdinhthuan/Kokoro-Vietnamese.git"
  "$VENV_DIR/bin/python" -c "import kokoro_vietnamese" || {
    echo "❌ Failed to import kokoro_vietnamese after install." >&2
    exit 1
  }
  if [ ! -s "$VI_MODEL_FILE" ]; then
    curl -fL "https://huggingface.co/contextboxai/Kokoro-Vietnamese/resolve/main/kokoro_vi.onnx" -o "$VI_MODEL_FILE.tmp"
    mv "$VI_MODEL_FILE.tmp" "$VI_MODEL_FILE"
  fi
  if [ ! -s "$VI_VOICES_FILE" ]; then
    curl -fL "https://huggingface.co/contextboxai/Kokoro-Vietnamese/resolve/main/voices.bin" -o "$VI_VOICES_FILE.tmp" && mv "$VI_VOICES_FILE.tmp" "$VI_VOICES_FILE" || rm -f "$VI_VOICES_FILE.tmp"
  fi
fi
chown -R "$SERVICE_USER:$SERVICE_USER" "$MODEL_DIR"

# 4. Run quick local benchmark before enabling systemd
echo "⚡ Running Kokoro ONNX synthesis benchmark..."
KOKORO_MODEL_PATH="$MODEL_FILE" KOKORO_VOICES_PATH="$VOICES_FILE" \
  "$VENV_DIR/bin/python" "$BACKEND_DIR/tools/kokoro_tts_server.py" --benchmark

# 5. Install systemd unit: quizfast-kokoro.service (127.0.0.1:8880)
cat > /etc/systemd/system/quizfast-kokoro.service <<EOF
[Unit]
Description=QuizFast Kokoro-82M ONNX TTS Microservice (Loopback)
After=network.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$BACKEND_DIR
Environment="OMP_NUM_THREADS=2"
Environment="KOKORO_MODEL_PATH=$MODEL_FILE"
Environment="KOKORO_VOICES_PATH=$VOICES_FILE"
Environment="KOKORO_VI_MODEL_DIR=$VI_MODEL_DIR"
Environment="KOKORO_VI_MODEL_PATH=$VI_MODEL_FILE"
Environment="KOKORO_VI_IDLE_UNLOAD_SECONDS=600"
Environment="KOKORO_MP3_BITRATE=64k"
ExecStart=$VENV_DIR/bin/uvicorn tools.kokoro_tts_server:app --host 127.0.0.1 --port 8880 --workers 1
Restart=always
RestartSec=3
MemoryMax=2G

[Install]
WantedBy=multi-user.target
EOF

# 6. Install systemd unit: quizfast-audio-pregen.service (sequential low-priority background worker)
cat > /etc/systemd/system/quizfast-audio-pregen.service <<EOF
[Unit]
Description=QuizFast Sequential Audio Pre-Generator (US Primary)
After=quizfast-kokoro.service
Requires=quizfast-kokoro.service

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$BACKEND_DIR
EnvironmentFile=-$QUIZFAST_ENV_FILE
Environment="KOKORO_TTS_URL=http://127.0.0.1:8880"
ExecStart=$VENV_DIR/bin/python $BACKEND_DIR/tools/pregen_audio_worker.py --sleep-ms 150 --poll-interval 300
Nice=19
CPUQuota=40%
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

# 7. Wire KOKORO_TTS_URL into quizfast env file if not already set (and upgrade legacy af_bella default)
if [ -f "$QUIZFAST_ENV_FILE" ]; then
  if ! grep -q "^KOKORO_TTS_URL=" "$QUIZFAST_ENV_FILE"; then
    printf "\n# Server-side Kokoro-82M TTS\nKOKORO_TTS_URL=http://127.0.0.1:8880\nKOKORO_DEFAULT_VOICE=af_heart\n" >> "$QUIZFAST_ENV_FILE"
  elif grep -q "^KOKORO_DEFAULT_VOICE=af_bella$" "$QUIZFAST_ENV_FILE"; then
    sed -i 's/^KOKORO_DEFAULT_VOICE=af_bella$/KOKORO_DEFAULT_VOICE=af_heart/' "$QUIZFAST_ENV_FILE"
  fi
fi

# 8. Reload & start services
systemctl daemon-reload
systemctl enable --now quizfast-kokoro.service
sleep 2
curl -sf http://127.0.0.1:8880/health && echo ""
systemctl enable --now quizfast-audio-pregen.service
systemctl restart quizfast.service || true

echo "=================================================="
echo "✅ HOÀN TẤT CÀI ĐẶT SERVER-SIDE KOKORO TTS!"
echo "👉 Microservice: http://127.0.0.1:8880/health"
echo "👉 Pre-gen logs: journalctl -u quizfast-audio-pregen -f"
echo "=================================================="
