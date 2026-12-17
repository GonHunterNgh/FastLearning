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
let opChain = Promise.resolve();
let activeOps = 0;
const IDLE_UNLOAD_MS = 15 * 60 * 1000; // 15 phút không hoạt động thì tự động thu hồi RAM

function serializeOp(fn) {
  activeOps++;
  cancelIdleTimer();
  const next = opChain.then(fn, fn);
  opChain = next.catch(() => {});
  return next.finally(() => {
    activeOps = Math.max(0, activeOps - 1);
    if (activeOps === 0 && ttsInstance) {
      resetIdleTimer();
    }
  });
}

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
    if (activeOps > 0) return;
    if (ttsInstance) {
      try {
        if (typeof ttsInstance.dispose === 'function') {
          ttsInstance.dispose();
        }
      } catch (_) {}
      ttsInstance = null;
      initPromise = null;
      try {
        self.postMessage({ type: 'idle_unloaded' });
      } catch (_) {}
    }
  }, IDLE_UNLOAD_MS);
}

async function configureWasmThreads() {
  try {
    const isIsolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined';
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    // Đảm bảo khi crossOriginIsolated là false (đặc biệt trên mobile), cấu hình an toàn numThreads = 1 để không bị crash Web Worker
    const targetThreads = (!isMobile && isIsolated) ? Math.min(4, Math.max(1, Math.floor(cores / 2))) : 1;

    const { env } = await import('@huggingface/transformers');
    if (env && env.backends && env.backends.onnx && env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = targetThreads;
    }
  } catch (e) {
    // Silent failover to single-threaded runtime
  }
}

async function getTTS(progressCallback) {
  if (ttsInstance) return ttsInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await configureWasmThreads();
      const { KokoroTTS } = await import('kokoro-js');

      // Trên thiết bị di động: Luôn dùng Q4 (INT4) ~290MB, tương thích mượt mà 100% trên thiết bị di động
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

      // Tất cả nền tảng: WASM Q4 (ổn định, chất lượng tốt nhất)
      const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
        dtype: 'q4',
        device: 'wasm',
        progress_callback: (info) => {
          if (typeof progressCallback === 'function') {
            progressCallback(info);
          }
        },
      });
      currentDevice = 'wasm_q4';
      ttsInstance = tts;
      return tts;
    } catch (err) {
      initPromise = null;
      throw err;
    }
  })();

  return initPromise;
}

async function precacheWorkerVoices() {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open('kokoro-voices');
    const voiceIds = ['af_bella', 'bf_emma'];
    await Promise.all(
      voiceIds.map(async (v) => {
        const hfUrl = `https://huggingface.co/onnx-community/Kokoro-82M-ONNX/resolve/main/voices/${v}.bin`;
        try {
          const matched = await cache.match(hfUrl);
          if (matched) return;
        } catch (_) {}
        try {
          const localRes = await fetch(`/voices/${v}.bin`);
          if (localRes.ok) {
            const buf = await localRes.arrayBuffer();
            await cache.put(
              hfUrl,
              new Response(buf, {
                headers: { 'Content-Type': 'application/octet-stream' },
              })
            );
          }
        } catch (_) {}
      })
    );
  } catch (_) {}
}

self.onmessage = (e) => {
  const { id, type, text, voice, speed, emotion } = e.data || {};

  if (type === 'ping') {
    self.postMessage({ id, type: 'pong' });
    return;
  }

  if (type === 'unload') {
    serializeOp(async () => {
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
    });
    return;
  }

  if (type === 'init') {
    serializeOp(async () => {
      try {
        await getTTS((progress) => {
          self.postMessage({ id, type: 'progress', progress });
        });
        await precacheWorkerVoices();
        self.postMessage({ id, type: 'init_done', device: currentDevice });
      } catch (err) {
        self.postMessage({ id, type: 'error', error: err?.message || String(err) });
      }
    });
    return;
  }

  if (type === 'generate') {
    serializeOp(async () => {
      try {
        const tts = await getTTS();
        const numericSpeed = typeof speed === 'number' && Number.isFinite(speed) ? speed : 1.0;
        const targetEmotion = emotion || 'articulate';
        let textToSpeak = typeof text === 'string' ? text.trim() : '';
        if (textToSpeak) {
          if (targetEmotion === 'energetic') {
            if (textToSpeak.endsWith('.')) {
              textToSpeak = `${textToSpeak.slice(0, -1)}!`;
            } else if (!/[.!?…]$/.test(textToSpeak)) {
              textToSpeak = `${textToSpeak}!`;
            }
          } else {
            if (!/[.!?…]$/.test(textToSpeak)) {
              textToSpeak = `${textToSpeak}.`;
            }
          }
        } else {
          textToSpeak = text;
        }
        const audio = await tts.generate(textToSpeak, {
          voice: voice || 'af_bella',
          speed: numericSpeed,
        });
        const blob = audio.toBlob();
        self.postMessage({ id, type: 'generate_done', blob });
      } catch (err) {
        self.postMessage({ id, type: 'error', error: err?.message || String(err) });
      }
    });
    return;
  }
};
