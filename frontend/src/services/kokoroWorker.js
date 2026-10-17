/**
 * kokoroWorker.js
 * 
 * Web Worker độc lập chạy Kokoro-82M ONNX Text-to-Speech trong luồng nền.
 * Giữ cho luồng giao diện chính của React luôn mượt mà 60 FPS.
 * Hỗ trợ Q4 Quantization cho thiết bị di động và tự động giải phóng RAM sau 3 phút idle.
 */

let ttsInstance = null;
let initPromise = null;
let currentDevice = 'wasm';
let idleTimer = null;
const IDLE_UNLOAD_MS = 3 * 60 * 1000; // 3 phút không hoạt động thì tự động thu hồi RAM

const isMobile = typeof navigator !== 'undefined' && (
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
);

function cancelIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function resetIdleTimer() {
  cancelIdleTimer();
  idleTimer = setTimeout(() => {
    if (ttsInstance) {
      try {
        if (typeof ttsInstance.dispose === 'function') {
          ttsInstance.dispose();
        }
      } catch (_) {}
      ttsInstance = null;
      initPromise = null;
    }
  }, IDLE_UNLOAD_MS);
}

async function configureWasmThreads() {
  try {
    const isIsolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    // Khi trình duyệt đã bật Cross-Origin Isolation (COOP/COEP), chia tải ra tối đa 4 luồng
    // Khi chưa isolated (e.g. Safari không có SharedArrayBuffer), giữ an toàn ở 1 luồng
    const targetThreads = isIsolated ? Math.min(4, Math.max(1, Math.floor(cores / 2))) : 1;

    const { env } = await import('@huggingface/transformers');
    if (env && env.backends && env.backends.onnx && env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = targetThreads;
    }
  } catch (e) {
    console.warn('Unable to configure ONNX wasm threads:', e);
  }
}

async function getTTS(progressCallback) {
  if (ttsInstance) return ttsInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await configureWasmThreads();
      const { KokoroTTS } = await import('kokoro-js');

      // Trên thiết bị di động: Luôn dùng Q4 (INT4) ~42MB, ~150MB RAM để tránh văng RAM và quá nhiệt
      if (isMobile) {
        const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
          dtype: 'q4',
          device: 'wasm',
          progress_callback: (info) => {
            if (typeof progressCallback === 'function') {
              progressCallback(info);
            }
          },
        });
        ttsInstance = tts;
        currentDevice = 'wasm_q4';
        return tts;
      }

      // Trên máy tính (Desktop): Ưu tiên WebGPU nếu có
      const hasWebGPU = typeof navigator !== 'undefined' && Boolean(navigator.gpu);
      if (hasWebGPU) {
        try {
          const adapter = await navigator.gpu.requestAdapter();
          if (!adapter) throw new Error('No WebGPU adapter available');
          const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
            dtype: 'fp32',
            device: 'webgpu',
            progress_callback: (info) => {
              if (typeof progressCallback === 'function') {
                progressCallback(info);
              }
            },
          });
          ttsInstance = tts;
          currentDevice = 'webgpu';
          return tts;
        } catch (gpuErr) {
          console.warn('WebGPU init failed, falling back to WASM q8:', gpuErr);
        }
      }

      // Mặc định WASM Q4 trên Desktop: Tối ưu dung lượng tải (~42MB thay vì 80MB) và tốc độ nhanh hơn
      let tts;
      try {
        tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
          dtype: 'q4',
          device: 'wasm',
          progress_callback: (info) => {
            if (typeof progressCallback === 'function') {
              progressCallback(info);
            }
          },
        });
        currentDevice = 'wasm_q4';
      } catch (q4Err) {
        console.warn('Desktop WASM Q4 failed, falling back to q8:', q4Err);
        tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: (info) => {
            if (typeof progressCallback === 'function') {
              progressCallback(info);
            }
          },
        });
        currentDevice = 'wasm_q8';
      }
      ttsInstance = tts;
      return tts;
    } catch (err) {
      initPromise = null;
      throw err;
    }
  })();

  return initPromise;
}

self.onmessage = async (e) => {
  const { id, type, text, voice, speed } = e.data || {};

  if (type === 'ping') {
    self.postMessage({ id, type: 'pong' });
    return;
  }

  if (type === 'unload') {
    cancelIdleTimer();
    if (ttsInstance) {
      try {
        if (typeof ttsInstance.dispose === 'function') {
          ttsInstance.dispose();
        }
      } catch (_) {}
      ttsInstance = null;
      initPromise = null;
    }
    self.postMessage({ id, type: 'unload_done' });
    return;
  }

  if (type === 'init') {
    cancelIdleTimer();
    try {
      await getTTS((progress) => {
        self.postMessage({ id, type: 'progress', progress });
      });
      self.postMessage({ id, type: 'init_done', device: currentDevice });
    } catch (err) {
      self.postMessage({ id, type: 'error', error: err?.message || String(err) });
    } finally {
      resetIdleTimer();
    }
    return;
  }

  if (type === 'generate') {
    cancelIdleTimer();
    try {
      const tts = await getTTS();
      const numericSpeed = typeof speed === 'number' && Number.isFinite(speed) ? speed : 1.0;
      const audio = await tts.generate(text, {
        voice: voice || 'bf_emma',
        speed: numericSpeed,
      });
      const blob = audio.toBlob();
      self.postMessage({ id, type: 'generate_done', blob });
    } catch (err) {
      self.postMessage({ id, type: 'error', error: err?.message || String(err) });
    } finally {
      resetIdleTimer();
    }
    return;
  }
};
