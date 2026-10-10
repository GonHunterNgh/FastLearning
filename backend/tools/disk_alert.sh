#!/bin/sh
# Giám sát dung lượng cache/audio: cảnh báo nếu vượt ngưỡng 400MB
CACHE_DIR="${AUDIO_CACHE_DIR:-cache/audio}"

if [ ! -d "$CACHE_DIR" ]; then
  echo "Cache dir $CACHE_DIR does not exist."
  exit 0
fi

echo "=== Audio Cache Disk Status ==="
du -sh "$CACHE_DIR" || true
echo "Files count: $(ls "$CACHE_DIR" | wc -l | tr -d ' ')"

# Tính dung lượng tính theo KB (POSIX du -sk)
SIZE_KB=$(du -sk "$CACHE_DIR" | cut -f1 | tr -d ' ')
MAX_KB=409600  # 400MB = 400 * 1024 KB

if [ "$SIZE_KB" -gt "$MAX_KB" ]; then
  echo "⚠️ CẢNH BÁO: Audio cache vượt quá 400MB ($SIZE_KB KB > $MAX_KB KB)!"
  exit 1
fi

echo "✅ Audio cache dung lượng an toàn: ${SIZE_KB} KB <= ${MAX_KB} KB"
exit 0
