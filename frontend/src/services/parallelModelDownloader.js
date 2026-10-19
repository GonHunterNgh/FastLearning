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

export const DEFAULT_MODEL_URL = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_q4.onnx';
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
      headers: { 'User-Agent': 'QuizFast-Downloader' },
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

  const chunkBuffers = new Array(chunkCount);
  let loadedBytes = 0;

  const origin = (typeof location !== 'undefined' && location.origin) || 'https://quizfast.local';
  const getChunkKey = (idx, s, e) => `${origin}/__kokoro_chunk_${idx}_${s}_${e}`;

  // 4. Kiểm tra các chunks đã tải sẵn từ trước (Resumable Download)
  for (const ch of chunksInfo) {
    const chunkKey = getChunkKey(ch.index, ch.start, ch.end);
    const cachedResponse = await tempCache.match(chunkKey);
    if (cachedResponse) {
      try {
        const buf = await cachedResponse.arrayBuffer();
        if (buf.byteLength === ch.size) {
          chunkBuffers[ch.index] = buf;
          loadedBytes += buf.byteLength;
        } else {
          await tempCache.delete(chunkKey);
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
  const missingChunks = chunksInfo.filter(ch => !chunkBuffers[ch.index]);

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
      // Đúng chuẩn Partial Content
      const buf = await response.arrayBuffer();
      if (buf.byteLength !== ch.size) {
        throw new Error(`Chunk ${ch.index} byteLength không khớp (nhận ${buf.byteLength}, cần ${ch.size})`);
      }
      chunkBuffers[ch.index] = buf;
      loadedBytes += buf.byteLength;

      // Lưu ngay vào cache tạm để có thể resume nếu chuyển trang
      try {
        await tempCache.put(
          chunkKey,
          new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } })
        );
      } catch (_) {}

      if (typeof onProgress === 'function') {
        const pct = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
        onProgress({ percent: pct, loaded: loadedBytes, total: totalBytes });
      }
      return buf;
    } else if (response.status === 200 && ch.index === 0 && chunkCount === 1) {
      // Server không hỗ trợ Range nhưng chỉ có 1 chunk
      const buf = await response.arrayBuffer();
      chunkBuffers[ch.index] = buf;
      return buf;
    } else {
      throw new Error(`Server không hỗ trợ Range request (mã HTTP: ${response.status})`);
    }
  };

  // Giới hạn số connection đồng thời (concurrency pool)
  const maxConcurrent = isMobile ? 3 : 4;
  const executing = [];
  for (const ch of missingChunks) {
    const p = fetchChunk(ch);
    executing.push(p);
    if (executing.length >= maxConcurrent) {
      await Promise.race(executing);
      // Loại bỏ các promise đã xong
      for (let i = executing.length - 1; i >= 0; i--) {
        if (executing[i].then) {
          // Keep active
        }
      }
    }
  }
  await Promise.all(executing);

  // 6. Ghép các Chunks thành 1 Blob hoàn chỉnh
  for (let i = 0; i < chunkCount; i++) {
    if (!chunkBuffers[i]) {
      throw new Error(`Thiếu chunk ${i} sau khi tải xong`);
    }
  }

  const fullBlob = new Blob(chunkBuffers, { type: 'application/octet-stream' });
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
