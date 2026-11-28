#!/bin/sh
# Giám sát dung lượng cache/audio: cảnh báo khi >=85% (~870 MiB), báo đầy ở trần 1 GiB (không tự xóa file cũ)
CACHE_DIR="${AUDIO_CACHE_DIR:-cache/audio}"
MAX_BYTES="${AUDIO_CACHE_MAX_BYTES:-1073741824}"   # 1 GiB = 1024^3 bytes
WARN_BYTES="${AUDIO_CACHE_WARN_BYTES:-912680550}"   # 85% của 1 GiB

if [ ! -d "$CACHE_DIR" ]; then
  echo "Cache dir $CACHE_DIR does not exist."
  exit 0
fi

echo "=== Audio Cache Disk Status ==="
if command -v python3 >/dev/null 2>&1; then
  STATS=$(python3 - "$CACHE_DIR" <<'PY'
import os, sys
d = sys.argv[1]
files, total = 0, 0
with os.scandir(d) as it:
    for e in it:
        if e.is_file(follow_symlinks=False) and e.name.endswith(".mp3"):
            files += 1
            total += e.stat(follow_symlinks=False).st_size
print(f"{files} {total}")
PY
  )
  FILES_COUNT=$(echo "$STATS" | awk '{print $1}')
  SIZE_BYTES=$(echo "$STATS" | awk '{print $2}')
else
  FILES_COUNT=$(find "$CACHE_DIR" -maxdepth 1 -type f -name '*.mp3' | wc -l | tr -d ' ')
  SIZE_KB=$(du -sk "$CACHE_DIR" | cut -f1 | tr -d ' ')
  SIZE_BYTES=$((SIZE_KB * 1024))
fi

echo "MP3 files: $FILES_COUNT | Bytes: $SIZE_BYTES / $MAX_BYTES"

if [ "$SIZE_BYTES" -ge "$MAX_BYTES" ]; then
  echo "🚨 ĐẦY TRẦN: Audio cache đạt giới hạn 1 GiB ($SIZE_BYTES >= $MAX_BYTES bytes) — đã tạm dừng ghi file mới!"
  exit 1
fi

if [ "$SIZE_BYTES" -ge "$WARN_BYTES" ]; then
  echo "⚠️ CẢNH BÁO: Audio cache đạt >=85% trần 1 GiB ($SIZE_BYTES >= $WARN_BYTES bytes)!"
  exit 2
fi

echo "✅ Audio cache dung lượng an toàn: ${SIZE_BYTES} bytes < ${WARN_BYTES} bytes (85%)"
exit 0
