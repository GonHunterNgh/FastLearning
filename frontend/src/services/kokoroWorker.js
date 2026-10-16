/**
 * kokoroWorker.js
 * 
 * Web Worker độc lập chạy Kokoro-82M ONNX Text-to-Speech trong luồng nền.
 * Giữ cho luồng giao diện chính của React luôn mượt mà 60 FPS.
 */

let ttsInstance = null;
let initPromise = null;
let currentDevice = 'wasm';

async function getTTS(progressCallback) {
  if (ttsInstance) return ttsInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const { KokoroTTS } = await import('kokoro-js');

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

      // Fallback WASM q8
      const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (info) => {
          if (typeof progressCallback === 'function') {
            progressCallback(info);
          }
        },
      });
      ttsInstance = tts;
      currentDevice = 'wasm';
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

  if (type === 'init') {
    try {
      await getTTS((progress) => {
        self.postMessage({ id, type: 'progress', progress });
      });
      self.postMessage({ id, type: 'init_done', device: currentDevice });
    } catch (err) {
      self.postMessage({ id, type: 'error', error: err?.message || String(err) });
    }
    return;
  }

  if (type === 'generate') {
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
    }
  }
};
