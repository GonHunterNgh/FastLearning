/**
 * kokoroWorker.js
 * 
 * Web Worker độc lập chạy Kokoro-82M ONNX Text-to-Speech trong luồng nền.
 * Giữ cho luồng giao diện chính của React luôn mượt mà 60 FPS.
 */

let ttsInstance = null;
let initPromise = null;

async function getTTS(progressCallback) {
  if (ttsInstance) return ttsInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const { KokoroTTS } = await import('kokoro-js');
      // Dùng bản lượng tử hoá INT8 (q8) siêu nhẹ (~80MB), vừa nhẹ vừa giữ chất lượng Studio
      const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
        dtype: 'q8',
        progress_callback: (info) => {
          if (typeof progressCallback === 'function') {
            progressCallback(info);
          }
        },
      });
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

  if (type === 'init') {
    try {
      await getTTS((progress) => {
        self.postMessage({ id, type: 'progress', progress });
      });
      self.postMessage({ id, type: 'init_done' });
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
