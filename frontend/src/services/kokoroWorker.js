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

function normalizeKokoroPcm(samples, sampleRate = 24000) {
  if (!samples || !samples.length) return samples;
  const fadeSamples = Math.min(Math.round(sampleRate * 0.005), Math.floor(samples.length / 8));
  for (let i = 0; i < fadeSamples; i += 1) {
    const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
    samples[i] *= gain;
    samples[samples.length - 1 - i] *= gain;
  }
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.abs(samples[i]);
    if (v > maxAbs) maxAbs = v;
  }
  const scale = maxAbs > 0.9 ? 0.9 / maxAbs : 1;
  for (let i = 0; i < samples.length; i += 1) {
    let s = samples[i] * scale;
    if (s > 0.95) s = 0.95;
    else if (s < -0.95) s = -0.95;
    samples[i] = s === 0 ? 0 : s;
  }
  return samples;
}

function cambridgeIpaToKokoroPhonemes(rawIpa, voice = 'af_bella') {
  if (!rawIpa || typeof rawIpa !== 'string') return '';
  // Take first variant if semicolon-separated heteronym IPA
  const first = rawIpa.split(';')[0] || '';
  const isUk = typeof voice === 'string' && (voice.startsWith('bf_') || voice.startsWith('bm_'));
  // Handle optional linking (r) FIRST, then strip POS labels like (n), (v.), (adj) BEFORE stripping outer /.../ or [...] delimiters
  let s = first.replace(/\(r\)/g, isUk ? '' : 'ɹ');
  s = s.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  s = s.replace(/^[/[]+|[/\]]+$/g, '').trim();
  if (!s) return '';
  // Strip syllable dots and whitespace
  s = s.replace(/\./g, '').replace(/\s+/g, '');
  if (!s) return '';
  // Map Cambridge Learner IPA symbols to Kokoro/Misaki eSpeak symbols
  s = s
    .replace(/tʃ/g, 'ʧ')
    .replace(/dʒ/g, 'ʤ')
    .replace(/r/g, 'ɹ')
    .replace(/g/g, 'ɡ')
    .replace(/e(?![ɪə])/g, 'ɛ')
    .replace(/ːː/g, 'ː');
  return s ? `${s}.` : '';
}

function isTokenSupportedByTokenizer(tokenizer, ch) {
  const model = tokenizer?.model;
  if (!model) return true;
  if (model.tokens_to_ids && typeof model.tokens_to_ids.has === 'function') {
    return model.tokens_to_ids.has(ch);
  }
  const vocab = model.vocab;
  if (!vocab) return true;
  if (Array.isArray(vocab)) {
    if (!model._quizfastVocabSet) {
      model._quizfastVocabSet = new Set(vocab);
    }
    return model._quizfastVocabSet.has(ch);
  }
  if (vocab instanceof Set) {
    return vocab.has(ch);
  }
  return Object.prototype.hasOwnProperty.call(vocab, ch);
}

self.onmessage = (e) => {
  const { id, type, text, voice, speed, emotion, ipa } = e.data || {};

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
        const selectedVoice = voice || 'af_bella';
        const bareWord = typeof textToSpeak === 'string'
          ? textToSpeak.replace(/[.!?…]+$/g, '').trim().toLowerCase()
          : '';
        let audio = null;
        if (bareWord === 'the') {
          if (tts.tokenizer && typeof tts.generate_from_ids === 'function') {
            try {
              const { input_ids } = tts.tokenizer('ðiː.', { truncation: true });
              audio = await tts.generate_from_ids(input_ids, {
                voice: selectedVoice,
                speed: numericSpeed,
              });
            } catch (_) {
              audio = null;
            }
          }
          if (!audio) {
            textToSpeak = targetEmotion === 'energetic' ? 'thee!' : 'thee.';
          }
        } else if (ipa && bareWord && !/\s/.test(bareWord) && tts.tokenizer && typeof tts.generate_from_ids === 'function') {
          const kokoroPhonemes = cambridgeIpaToKokoroPhonemes(ipa, selectedVoice);
          const allCharsSupported = !kokoroPhonemes || Array.from(kokoroPhonemes).every((ch) => (
            ch === ' ' || isTokenSupportedByTokenizer(tts.tokenizer, ch)
          ));
          if (kokoroPhonemes && allCharsSupported) {
            try {
              const { input_ids } = tts.tokenizer(kokoroPhonemes, { truncation: true });
              audio = await tts.generate_from_ids(input_ids, {
                voice: selectedVoice,
                speed: numericSpeed,
              });
            } catch (_) {
              audio = null;
            }
          }
        }
        if (!audio) {
          audio = await tts.generate(textToSpeak, {
            voice: selectedVoice,
            speed: numericSpeed,
          });
        }
        if (audio && audio.audio && audio.audio.length) {
          normalizeKokoroPcm(audio.audio, audio.sampling_rate || 24000);
        }
        const blob = audio.toBlob();
        self.postMessage({ id, type: 'generate_done', blob });
      } catch (err) {
        self.postMessage({ id, type: 'error', error: err?.message || String(err) });
      }
    });
    return;
  }
};
