/**
 * parallelModelDownloader.js
 * 
 * Module tải song song Model Kokoro TTS (Q4 INT4 ~290MB) bằng HTTP Range Chunks:
 * 1. Hỗ trợ Same-Origin Cache API ('transformers-cache'): Ghi trực tiếp vào URL Hugging Face
 *    để Transformers.js / KokoroTTS.from_pretrained nhận diện 0ms mà không cần download lại.
 * 2. Tải song song đa luồng (3-4 chunks trên mobile, 6 chunks trên desktop) tận dụng tối đa băng thông.
 * 3. Hỗ trợ tải tiếp sức (Resumable): Lưu các chunk đã hoàn thành vào cache tạm 'kokoro-chunks-temp',
 *    chuyển từ Landing sang App không bị tải lại từ đầu.
 * 4. Tự động dọn dẹp (Clean up): Sau khi ghép thành Blob hoàn chỉnh và ghi vào transformers-cache,
 *    xóa ngay các chunk tạm thời để tiết kiệm tối đa dung lượng ổ đĩa.
 * 5. Tôn trọng chế độ Data Saver (4G) & Battery Protection.
 */

export const DEFAULT_MODEL_URL = 'https://huggingface.co/onnx-community/Kokoro-82M-ONNX/resolve/main/onnx/model_q4.onnx';
export const EXPECTED_MODEL_SIZE_BYTES = 304677764; // ~290.56 MB
const TEMP_CHUNK_CACHE = 'kokoro-chunks-temp';
const TRANSFORMERS_CACHE = 'transformers-cache';

/**
 * Kiểm tra xem model đã nằm trong cache trình duyệt chưa
 */
export async function isModelCached(modelUrl = DEFAULT_MODEL_URL) {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(TRANSFORMERS_CACHE);
    const match = await cache.match(modelUrl);
    return Boolean(match);
  } catch (_) {
    return false;
  }
}

/**
 * Kiểm tra người dùng có đang bật chế độ tiết kiệm dữ liệu di động không
 */
export function isDataSaverEnabled() {
  if (typeof navigator === 'undefined') return false;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (conn) {
    if (conn.saveData === true) return true;
    if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return true;
  }
  return false;
}

/**
 * Lấy kích thước Content-Length của model qua HEAD request
 */
export async function getModelContentLength(modelUrl = DEFAULT_MODEL_URL) {
  try {
    const res = await fetch(modelUrl, {
      method: 'HEAD',
      mode: 'cors',
    });
    if (res.ok) {
      const len = res.headers.get('content-length');
      if (len) {
        const parsed = parseInt(len, 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
  } catch (e) {
    console.warn('HEAD request failed for model, using fallback size estimate:', e);
  }
  return EXPECTED_MODEL_SIZE_BYTES;
}

/**
 * Tải model song song theo từng Range Chunks và inject vào transformers-cache
 */
export async function downloadModelParallel({
  modelUrl = DEFAULT_MODEL_URL,
  onProgress = null,
  signal = null,
  priority = 'low'
} = {}) {
  if (typeof caches === 'undefined') {
    throw new Error('CacheStorage không được hỗ trợ trên trình duyệt này');
  }

  // 1. Kiểm tra nếu đã có sẵn trong transformers-cache thì bỏ qua
  if (await isModelCached(modelUrl)) {
    if (typeof onProgress === 'function') {
      onProgress({ percent: 100, loaded: EXPECTED_MODEL_SIZE_BYTES, total: EXPECTED_MODEL_SIZE_BYTES });
    }
    return true;
  }

  // 2. Xác định số chunks tối ưu theo thiết bị
  const isMobile = typeof navigator !== 'undefined' && (
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
  // Trên mobile hoặc mạng chậm: chia 4 chunks (~72MB/chunk). Trên desktop: chia 6 chunks (~48MB/chunk).
  const chunkCount = isMobile || isDataSaverEnabled() ? 4 : 6;

  const totalBytes = await getModelContentLength(modelUrl);
  const chunkSize = Math.ceil(totalBytes / chunkCount);
  const tempCache = await caches.open(TEMP_CHUNK_CACHE);

  // 3. Khởi tạo danh sách chunks
  const chunksInfo = [];
  for (let i = 0; i < chunkCount; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize - 1, totalBytes - 1);
    chunksInfo.push({ index: i, start, end, size: end - start + 1 });
  }

  const cachedChunkFlags = new Array(chunkCount).fill(false);
  const fallbackMemoryParts = new Array(chunkCount).fill(null);
  let loadedBytes = 0;

  const origin = (typeof location !== 'undefined' && location.origin) || '';
  const getChunkKey = (idx, s, e) => `${origin}/__kokoro_chunk_${idx}_${s}_${e}`;

  const readResponseAsBlob = async (res) => {
    if (res && typeof res.blob === 'function') {
      return res.blob();
    }
    const buf = await res.arrayBuffer();
    return new Blob([buf], { type: 'application/octet-stream' });
  };

  // 4. Kiểm tra các chunks đã tải sẵn từ trước (Resumable Download) mà không giữ ArrayBuffer trong RAM
  for (const ch of chunksInfo) {
    const chunkKey = getChunkKey(ch.index, ch.start, ch.end);
    const cachedResponse = await tempCache.match(chunkKey);
    if (cachedResponse) {
      try {
        const headerLen = cachedResponse.headers && typeof cachedResponse.headers.get === 'function'
          ? parseInt(cachedResponse.headers.get('content-length') || '', 10)
          : NaN;
        if (Number.isFinite(headerLen) && headerLen === ch.size) {
          cachedChunkFlags[ch.index] = true;
          loadedBytes += headerLen;
        } else {
          const blob = await readResponseAsBlob(cachedResponse);
          if (blob.size === ch.size) {
            cachedChunkFlags[ch.index] = true;
            loadedBytes += blob.size;
          } else {
            await tempCache.delete(chunkKey);
          }
        }
      } catch (_) {
        await tempCache.delete(chunkKey);
      }
    }
  }

  if (typeof onProgress === 'function') {
    const pct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
    onProgress({ percent: pct, loaded: loadedBytes, total: totalBytes });
  }

  // 5. Tải các chunks còn thiếu song song
  const missingChunks = chunksInfo.filter(ch => !cachedChunkFlags[ch.index]);

  const storeChunkPart = async (ch, chunkKey, chunkBlob) => {
    try {
      await tempCache.put(
        chunkKey,
        new Response(chunkBlob, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(chunkBlob.size),
          },
        })
      );
    } catch (_) {
      // CacheStorage write failed (e.g. quota): retain single part in memory as fallback
      fallbackMemoryParts[ch.index] = chunkBlob;
    }
    cachedChunkFlags[ch.index] = true;
  };

  const fetchChunk = async (ch) => {
    if (signal && signal.aborted) throw new Error('Download aborted');

    const chunkKey = getChunkKey(ch.index, ch.start, ch.end);
    const fetchHeaders = {
      Range: `bytes=${ch.start}-${ch.end}`,
    };

    let response;
    try {
      response = await fetch(modelUrl, {
        headers: fetchHeaders,
        mode: 'cors',
        signal,
        priority: priority === 'low' ? 'low' : 'auto',
      });
    } catch (err) {
      console.warn(`Lỗi fetch chunk ${ch.index}:`, err);
      throw err;
    }

    if (response.status === 206) {
      // Đúng chuẩn Partial Content — đọc thành Blob và đổ ngay xuống CacheStorage để tránh giữ 290MB ArrayBuffer trên JS heap
      const chunkBlob = await readResponseAsBlob(response);
      if (chunkBlob.size !== ch.size) {
        throw new Error(`Chunk ${ch.index} byteLength không khớp (nhận ${chunkBlob.size}, cần ${ch.size})`);
      }
      loadedBytes += chunkBlob.size;

      // Lưu ngay vào cache tạm để có thể resume nếu chuyển trang
      await storeChunkPart(ch, chunkKey, chunkBlob);

      if (typeof onProgress === 'function') {
        const pct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
        onProgress({ percent: pct, loaded: loadedBytes, total: totalBytes });
      }
      return true;
    } else if (response.status === 200 && ch.index === 0 && chunkCount === 1) {
      // Server không hỗ trợ Range nhưng chỉ có 1 chunk
      const chunkBlob = await readResponseAsBlob(response);
      loadedBytes += chunkBlob.size;
      await storeChunkPart(ch, chunkKey, chunkBlob);
      return true;
    } else {
      throw new Error(`Server không hỗ trợ Range request (mã HTTP: ${response.status})`);
    }
  };

  // Giới hạn số connection đồng thời (concurrency pool)
  const maxConcurrent = isMobile ? 3 : 4;
  const executing = new Set();
  for (const ch of missingChunks) {
    const p = fetchChunk(ch).finally(() => executing.delete(p));
    executing.add(p);
    if (executing.size >= maxConcurrent) {
      await Promise.race(executing);
    }
  }
  await Promise.all(executing);

  // 6. Ghép các Chunks từ disk-backed Response.blob() thay vì giữ toàn bộ ArrayBuffer trong RAM
  const blobParts = [];
  for (let i = 0; i < chunkCount; i++) {
    if (!cachedChunkFlags[i]) {
      throw new Error(`Thiếu chunk ${i} sau khi tải xong`);
    }
    if (fallbackMemoryParts[i]) {
      blobParts.push(fallbackMemoryParts[i]);
      fallbackMemoryParts[i] = null;
    } else {
      const ch = chunksInfo[i];
      const chunkKey = getChunkKey(ch.index, ch.start, ch.end);
      const cachedRes = await tempCache.match(chunkKey);
      if (!cachedRes) {
        throw new Error(`Thiếu chunk ${i} trong cache tạm`);
      }
      const partBlob = await readResponseAsBlob(cachedRes);
      if (partBlob.size !== ch.size && !(chunkCount === 1 && partBlob.size > 0)) {
        throw new Error(`Chunk ${i} kích thước không khớp (nhận ${partBlob.size}, cần ${ch.size})`);
      }
      blobParts.push(partBlob);
    }
  }

  const fullBlob = new Blob(blobParts, { type: 'application/octet-stream' });
  const transformersCache = await caches.open(TRANSFORMERS_CACHE);

  // 7. Inject vào Cache Storage với key chuẩn Hugging Face
  const cacheResponse = new Response(fullBlob, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(fullBlob.size),
    },
  });
  await transformersCache.put(modelUrl, cacheResponse);

  // 8. Tự động dọn dẹp các chunk tạm để tiết kiệm 290MB bộ nhớ đĩa
  try {
    await caches.delete(TEMP_CHUNK_CACHE);
  } catch (_) {}

  // 9. Xin quyền lưu trữ bền vững (Persistent Storage)
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      await navigator.storage.persist();
    } catch (_) {}
  }

  if (typeof onProgress === 'function') {
    onProgress({ percent: 100, loaded: totalBytes, total: totalBytes });
  }

  return true;
}
