/**
 * kokoroClient.js
 * 
 * Client Bridge kết nối giao diện React với Kokoro Web Worker & Local Storage:
 * 1. Quản lý trạng thái khởi tạo model: idle -> loading (kèm % tiến trình) -> ready -> error.
 * 2. Kết hợp với localAudioStorage: Trước khi gen từ mới, kiểm tra IndexedDB trước.
 * 3. Hỗ trợ hàng đợi yêu cầu (Request Queue), tham số tốc độ đọc (speed) và tải trước (Smart Prefetch).
 * 4. Bảo vệ dữ liệu di động (Data-Saver / 4G): Cảnh báo dung lượng ~80MB và chặn tải ngầm ngoài ý muốn khi bật tiết kiệm dữ liệu.
 */

import { getLocalAudio, hasLocalAudio, saveLocalAudio, requestPersistentStorage, getLocalAudioStats, clearLocalAudioCache } from './localAudioStorage.js';
import { downloadModelParallel, isModelCached } from './parallelModelDownloader.js';
import { getAppSettings } from './storage.js';

export const KOKORO_VOICES = [
  { id: 'af_bella', label: '🇺🇸 Bella (Nữ Mỹ — Mặc định)', lang: 'en-us', gender: 'female' },
  { id: 'af_heart', label: '🇺🇸 Heart (Nữ Mỹ — Hạng A)', lang: 'en-us', gender: 'female' },
  { id: 'bf_emma', label: '🇬🇧 Emma (Nữ Anh)', lang: 'en-gb', gender: 'female' },
];

export const DEFAULT_KOKORO_VOICE = 'af_bella';

export const KOKORO_EMOTIONS = [
  {
    id: 'articulate',
    label: '🎯 Luyện phát âm (Rõ âm đuôi & trọng âm)',
    shortLabel: 'Rõ âm chuẩn',
    description: 'Ngắt nhịp chuẩn, nhấn rõ âm cuối và trọng âm để dễ bắt chước',
    speedMultiplier: 0.92,
  },
  {
    id: 'energetic',
    label: '⚡ Hào hứng (Nhấn mạnh & Năng lượng)',
    shortLabel: 'Hào hứng',
    description: 'Ngữ điệu dứt khoát, âm vực cao, giọng truyền cảm hứng',
    speedMultiplier: 1.05,
  },
  {
    id: 'natural',
    label: '🌿 Tự nhiên (Đàm thoại hàng ngày)',
    shortLabel: 'Tự nhiên',
    description: 'Nhịp điệu mềm mại, nói tự nhiên như người bản xứ',
    speedMultiplier: 1.0,
  },
];

export const DEFAULT_KOKORO_EMOTION = 'articulate';

export const KOKORO_MODEL_SIZE_MB = 290;
export const KOKORO_CONFIRM_STORAGE_KEY = 'quizfast_kokoro_q4_confirmed_v2';
export const LEGACY_KOKORO_CONFIRM_KEYS = [
  'quizfast_kokoro_80mb_confirmed_v1',
  'quizfast_kokoro_confirmed_v1',
];

export const CRASH_COUNT_KEY = 'quizfast_kokoro_crash_count';
export const CRASH_META_KEY = 'quizfast_kokoro_crash_meta';
export const CRASH_COUNT_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ tự động khôi phục sau crash

function getCurrentAppVersion() {
  try {
    if (typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__) {
      return String(__APP_VERSION__);
    }
  } catch (_) {}
  return 'dev';
}

export function resetKokoroCrashCount() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(CRASH_COUNT_KEY);
    localStorage.removeItem(CRASH_META_KEY);
  } catch (_) {}
}

export function getKokoroCrashCount() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const rawCount = localStorage.getItem(CRASH_COUNT_KEY);
    const count = parseInt(rawCount || '0', 10);
    if (!Number.isFinite(count) || count <= 0) return 0;

    const currentVersion = getCurrentAppVersion();
    const rawMeta = localStorage.getItem(CRASH_META_KEY);
    if (rawMeta) {
      try {
        const meta = JSON.parse(rawMeta);
        const expired = !meta || typeof meta.updatedAt !== 'number' || (Date.now() - meta.updatedAt > CRASH_COUNT_TTL_MS);
        const versionChanged = Boolean(meta?.version && meta.version !== currentVersion);
        if (expired || versionChanged) {
          resetKokoroCrashCount();
          return 0;
        }
      } catch (_) {
        resetKokoroCrashCount();
        return 0;
      }
    } else {
      // Legacy crash count chưa có metadata -> gắn mốc TTL để tự động reset sau 24h hoặc bản deploy mới
      try {
        localStorage.setItem(CRASH_META_KEY, JSON.stringify({ updatedAt: Date.now(), version: currentVersion }));
      } catch (_) {}
    }

    return count;
  } catch (_) {
    return 0;
  }
}

export function incrementKokoroCrashCount() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const cnt = getKokoroCrashCount() + 1;
    localStorage.setItem(CRASH_COUNT_KEY, String(cnt));
    localStorage.setItem(CRASH_META_KEY, JSON.stringify({ updatedAt: Date.now(), version: getCurrentAppVersion() }));
    return cnt;
  } catch (_) {
    return 0;
  }
}

export function isKokoroAutoDisabled() {
  return getKokoroCrashCount() >= 2;
}

/**
 * Chuyển đổi chuỗi tốc độ (vd: '-20%', '0%', '+20%') hoặc số sang hệ số speed chuẩn (0.5 -> 2.0)
 * Kết hợp với hệ số sắc thái (emotion) nếu có.
 */
export function rateToKokoroSpeed(rateOrSpeed = '0%', emotion = null) {
  let base = 1.0;
  if (typeof rateOrSpeed === 'number' && Number.isFinite(rateOrSpeed)) {
    base = Math.min(2.0, Math.max(0.5, Number(rateOrSpeed.toFixed(2))));
  } else if (typeof rateOrSpeed === 'string') {
    const trimmed = rateOrSpeed.trim();
    const pctMatch = trimmed.match(/^([+-]?\d+(?:\.\d+)?)%$/);
    if (pctMatch) {
      const pct = parseFloat(pctMatch[1]);
      base = Math.min(2.0, Math.max(0.5, Number((1 + pct / 100).toFixed(2))));
    } else {
      const num = parseFloat(trimmed);
      if (Number.isFinite(num) && num > 0) {
        base = Math.min(2.0, Math.max(0.5, Number(num.toFixed(2))));
      }
    }
  }

  if (!emotion) return base;
  const emoConfig = KOKORO_EMOTIONS.find((e) => e.id === emotion);
  const mult = emoConfig ? emoConfig.speedMultiplier : 1.0;
  return Math.min(2.0, Math.max(0.5, Number((base * mult).toFixed(2))));
}

/**
 * Định dạng văn bản tối ưu cho Kokoro theo sắc thái cảm xúc:
 * - energetic: Thêm dấu ! để nâng cao độ và gia tăng năng lượng
 * - articulate / natural: Thêm dấu . ngắt nhịp để bật rõ trọng âm và âm đuôi
 */
export function formatTextForKokoro(text, emotion = 'articulate') {
  if (!text) return '';
  const trimmed = text.trim();
  if (!trimmed) return '';

  if (emotion === 'energetic') {
    if (trimmed.endsWith('.')) {
      return `${trimmed.slice(0, -1)}!`;
    }
    if (!/[.!?…]$/.test(trimmed)) {
      return `${trimmed}!`;
    }
    return trimmed;
  }

  // articulate hoặc natural:
  if (!/[.!?…]$/.test(trimmed)) {
    return `${trimmed}.`;
  }
  return trimmed;
}

/**
 * Tải trước các file binary giọng đọc Kokoro vào cache 'kokoro-voices' từ origin nội bộ
 * Tránh hoàn toàn việc bị nghẽn mạng hoặc phụ thuộc Hugging Face khi phát âm.
 */
export async function precacheKokoroVoices() {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open('kokoro-voices');
    const voiceIds = ['af_bella', 'bf_emma'];
    const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
    const cleanBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;

    await Promise.all(
      voiceIds.map(async (v) => {
        const hfUrl = `https://huggingface.co/onnx-community/Kokoro-82M-ONNX/resolve/main/voices/${v}.bin`;
        try {
          const matched = await cache.match(hfUrl);
          if (matched) return;
        } catch (_) {}

        // 1. Thử fetch từ file tĩnh nội bộ /voices/${v}.bin (0ms, không phụ thuộc mạng ngoài)
        try {
          const localRes = await fetch(`${cleanBase}/voices/${v}.bin`);
          if (localRes.ok) {
            const buf = await localRes.arrayBuffer();
            await cache.put(
              hfUrl,
              new Response(buf, {
                headers: { 'Content-Type': 'application/octet-stream' },
              })
            );
            return;
          }
        } catch (_) {}

        // 2. Dự phòng nạp từ Hugging Face
        try {
          const hfRes = await fetch(hfUrl);
          if (hfRes.ok) {
            const buf = await hfRes.arrayBuffer();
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
  } catch (_) {
    // Silent voice precache fallback
  }
}

export class KokoroClient {
  constructor() {
    this.worker = null;
    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    this.progress = null; // { progress, loaded, total }
    this.error = null;
    this.subscribers = new Set();
    this.wordSubscribers = new Set();
    this.drainSubscribers = new Set();
    this.pendingRequests = new Map();
    this.inFlightPromises = new Map();
    this._reqCounter = 0;
    this._prefetchQueue = [];
    this._prefetchChain = Promise.resolve();
    this._prefetchGen = 0;
    this._initFailed = false;
    this._isPrefetching = false;
    this._isPrefetchPaused = false;
    this._drainDeferredWhilePaused = false;
    this._loadStartedAt = 0;
    this._isUserRequestActive = false;
    this._activeUserRequests = 0;
    const isMobile = typeof navigator !== 'undefined' && (
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
    this._throttleDelayMs = isMobile ? 1200 : 1000;
    this._priorityYieldDelayMs = 300;
    let initialEmotion = DEFAULT_KOKORO_EMOTION;
    try {
      const settings = typeof getAppSettings === 'function' ? getAppSettings() : null;
      if (settings && settings.kokoroEmotion && KOKORO_EMOTIONS.some((e) => e.id === settings.kokoroEmotion)) {
        initialEmotion = settings.kokoroEmotion;
      }
    } catch (_) {}
    this.currentEmotion = initialEmotion;
  }

  setEmotion(emotion) {
    const valid = KOKORO_EMOTIONS.some((e) => e.id === emotion);
    this.currentEmotion = valid ? emotion : DEFAULT_KOKORO_EMOTION;
  }

  addWordListener(callback) {
    if (typeof callback === 'function') {
      this.wordSubscribers.add(callback);
      return () => this.wordSubscribers.delete(callback);
    }
    return () => {};
  }

  addDrainListener(callback) {
    if (typeof callback === 'function') {
      this.drainSubscribers.add(callback);
      return () => this.drainSubscribers.delete(callback);
    }
    return () => {};
  }

  _emitQueueDrained() {
    for (const cb of this.drainSubscribers) {
      try {
        cb();
      } catch (_) {}
    }
  }

  _emitWordSynthesized(data) {
    if (typeof this.onWordSynthesized === 'function') {
      try {
        this.onWordSynthesized(data);
      } catch (_) {}
    }
    for (const cb of this.wordSubscribers) {
      try {
        cb(data);
      } catch (_) {}
    }
  }

  isSupported() {
    return (
      typeof window !== 'undefined' &&
      typeof WebAssembly !== 'undefined'
    );
  }

  isWorkerAvailable() {
    if (this.status === 'error' || this._initFailed || isKokoroAutoDisabled()) return false;
    if (typeof window !== 'undefined') {
      return this.isSupported() && typeof Worker !== 'undefined';
    }
    return true;
  }

  canPrefetchLocally() {
    if (this.status === 'ready') return true;
    if (this._initFailed || this.status === 'error' || isKokoroAutoDisabled()) return false;
    if (this.isWorkerAvailable?.() === false) return false;
    if (this.isDataSaverOrMetered() && !this.hasConfirmedModelDownload()) return false;
    return true;
  }

  /**
   * Phát hiện chế độ tiết kiệm dữ liệu (Data Saver) hoặc kết nối di động (3G/4G/Cellular)
   * Trên iOS / Safari (không hỗ trợ Network Information API), mặc định coi thiết bị di động
   * là mạng có tính phí/giới hạn dung lượng để yêu cầu người dùng xác nhận trước khi tải model 290MB (B3 fix).
   */
  isDataSaverOrMetered() {
    if (typeof navigator === 'undefined') return false;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn) {
      if (conn.saveData === true) return true;
      if (conn.type === 'cellular') return true;
      if (['slow-2g', '2g', '3g'].includes(conn.effectiveType)) return true;
      return false;
    }
    // Safari / iOS fallback: không có Network Information API -> nhận diện mobile
    const ua = navigator.userAgent || '';
    const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
    return isMobile;
  }

  hasConfirmedModelDownload() {
    try {
      if (typeof localStorage === 'undefined') return false;
      if (localStorage.getItem(KOKORO_CONFIRM_STORAGE_KEY) === 'true') {
        return true;
      }
      for (const legacyKey of LEGACY_KOKORO_CONFIRM_KEYS) {
        if (localStorage.getItem(legacyKey) === 'true') {
          try {
            localStorage.setItem(KOKORO_CONFIRM_STORAGE_KEY, 'true');
          } catch (_) {}
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  setModelDownloadConfirmed(confirmed = true) {
    try {
      if (typeof localStorage === 'undefined') return;
      if (confirmed) {
        localStorage.setItem(KOKORO_CONFIRM_STORAGE_KEY, 'true');
      } else {
        localStorage.removeItem(KOKORO_CONFIRM_STORAGE_KEY);
        for (const legacyKey of LEGACY_KOKORO_CONFIRM_KEYS) {
          localStorage.removeItem(legacyKey);
        }
      }
    } catch {}
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    callback({ status: this.status, progress: this.progress, error: this.error });
    return () => this.subscribers.delete(callback);
  }

  _notify() {
    const state = { status: this.status, progress: this.progress, error: this.error };
    for (const cb of this.subscribers) {
      try {
        cb(state);
      } catch (_) {}
    }
  }

  _handleWorkerMessage(data) {
    const { id, type, progress, blob, error } = data || {};

    if (type === 'progress') {
      this.progress = progress;
      this._notify();
      return;
    }

    if (type === 'idle_unloaded') {
      // Bất biến: Chỉ reset về 'idle' khi model đang ở trạng thái 'ready'.
      // Tuyệt đối không thay đổi nếu đang 'loading', 'idle', hoặc 'error' để tránh phá vỡ tiến trình nạp song song hoặc cờ lỗi.
      if (this.status === 'ready') {
        this.status = 'idle';
        this.progress = null;
        this._notify();
      }
      return;
    }

    if (type === 'init_done') {
      this.status = 'ready';
      this._loadStartedAt = 0;
      this.progress = null;
      this.error = null;
      this._initFailed = false;
      this.setModelDownloadConfirmed(true);
      precacheKokoroVoices().catch(() => {});
      this._notify();
      const req = this.pendingRequests.get(id);
      if (req) {
        this.pendingRequests.delete(id);
        req.resolve(true);
      }
      return;
    }

    if (type === 'generate_done') {
      const req = this.pendingRequests.get(id);
      if (req) {
        this.pendingRequests.delete(id);
        req.resolve(blob);
      }
      return;
    }

    if (type === 'error') {
      const req = this.pendingRequests.get(id);
      if (req) {
        this.pendingRequests.delete(id);
        req.reject(new Error(error || 'Kokoro worker error'));
      }
      if (this.status === 'loading') {
        this._initFailed = true;
        this.status = 'error';
        this._loadStartedAt = 0;
        this.error = error;
        this._notify();
      }
    }
  }

  /**
   * Khởi tạo Web Worker (nếu trình duyệt cho phép)
   */
  _ensureWorker() {
    if (this.worker) return this.worker;
    if (!this.isSupported()) {
      throw new Error('Trình duyệt không hỗ trợ WebAssembly.');
    }

    if (typeof Worker === 'undefined') {
      return null;
    }

    try {
      this.worker = new Worker(
        new URL('./kokoroWorker.js', import.meta.url),
        { type: 'module' }
      );

      this.worker.onmessage = (e) => {
        this._handleWorkerMessage(e.data);
      };

      this.worker.onerror = (err) => {
        // Worker failure is reported to callers so they can use server TTS.
        incrementKokoroCrashCount();
        this._initFailed = true;
        this.status = 'error';
        this._loadStartedAt = 0;
        this.error = (err && err.message) || 'Voice worker error';
        for (const [, req] of this.pendingRequests.entries()) {
          try {
            req.reject(new Error(this.error));
          } catch (_) {}
        }
        this.pendingRequests.clear();
        this.worker = null;
        this._notify();
      };

      return this.worker;
    } catch (_) {
      // Voice worker spawn fallback
      this.worker = null;
      return null;
    }
  }

  /**
   * Giải phóng bộ nhớ RAM của model
   */
  unload() {
    this.status = 'idle';
    this._loadStartedAt = 0;
    this.progress = null;

    for (const [, req] of this.pendingRequests.entries()) {
      try {
        req.reject(new Error('Model unloaded'));
      } catch (_) {}
    }
    this.pendingRequests.clear();

    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'unload' });
        this.worker.terminate();
      } catch (_) {}
      this.worker = null;
    }
    this._notify();
  }

  /**
   * Tải trước model nếu chưa sẵn sàng
   * @param {object} [options={}] - { force?: boolean }
   */
  async loadModel(options = {}) {
    if (isKokoroAutoDisabled()) {
      this._initFailed = true;
      this.status = 'error';
      this.error = 'Thiết bị tự động vô hiệu hóa Kokoro để bảo vệ RAM.';
      this._notify();
      return false;
    }

    if (this.status === 'ready' && this.worker) return true;
    if (this.status === 'loading') {
      return new Promise((resolve, reject) => {
        const unsub = this.subscribe((state) => {
          if (state.status === 'ready') {
            unsub();
            resolve(true);
          } else if (state.status === 'error') {
            unsub();
            reject(new Error(state.error || 'Tải model thất bại'));
          } else if (state.status === 'idle') {
            unsub();
            reject(new Error('Model unloaded'));
          }
        });
      });
    }

    const force = Boolean(options && options.force);
    if (!force && typeof this.canPrefetchLocally === 'function' && !this.canPrefetchLocally()) {
      // Vẫn cho phép rơi xuống nhánh _ensureWorker() để reject đúng lỗi môi trường/worker khi đã lỗi hoặc thiếu WASM/Worker
      const blockedByErrorOrEnv =
        this._initFailed ||
        this.status === 'error' ||
        !this.isSupported() ||
        typeof Worker === 'undefined';
      if (!blockedByErrorOrEnv) {
        return false;
      }
    }

    if (force) {
      this._initFailed = false;
    }

    // Validate the execution environment before downloading the large model.
    // A blocked/missing worker must never move inference onto the UI thread.
    let worker;
    try {
      worker = this._ensureWorker();
      if (!worker) throw new Error('KOKORO_WORKER_UNAVAILABLE');
    } catch (err) {
      this._initFailed = true;
      this.status = 'error';
      this._loadStartedAt = 0;
      this.progress = null;
      this.error = err.message || String(err);
      this._notify();
      throw err;
    }

    this.status = 'loading';
    this._loadStartedAt = Date.now();
    this.error = null;
    this._notify();

    // 1. Kiểm tra Cache Storage, nếu chưa có thì tải song song đa luồng ngầm
    try {
      const cached = await isModelCached();
      if (!cached) {
        await downloadModelParallel({
          onProgress: (p) => {
            this.progress = { progress: p.percent, loaded: p.loaded, total: p.total };
            this._notify();
          },
        }).catch((e) => {
          console.warn('Parallel download error, falling back to direct worker fetch:', e);
        });
      }
    } catch (_) {}

    // Xin cấp quyền persistent storage một lần khi người dùng bắt đầu dùng Kokoro
    requestPersistentStorage().catch(() => {});

    if (this.worker !== worker) throw new Error(this.error || 'KOKORO_WORKER_UNAVAILABLE');
    const id = ++this._reqCounter;
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      worker.postMessage({ id, type: 'init' });
    });
  }

  /**
   * Tự động khởi động model ngầm nếu file model đã được tải về CacheStorage từ trước
   * Giúp 0ms delay khi người dùng bấm phát âm lần đầu, không bị nghẽn sang Azure.
   */
  async preloadIfCached() {
    if (this.status === 'ready' || this.status === 'loading') return;
    if (isKokoroAutoDisabled()) return;
    try {
      const cached = await isModelCached();
      if (cached) {
        this.loadModel({ force: true }).catch((err) => {
          console.warn('[KokoroClient] Preload if cached failed:', err);
        });
      }
    } catch (_) {}
  }

  _resolveVoice(voice) {
    return KOKORO_VOICES.some((v) => v.id === voice) ? voice : DEFAULT_KOKORO_VOICE;
  }

  _buildCacheKey(cleanWord, selectedVoice, speedOrRate = null, maybeEmotion = null, ipa = '') {
    const lower = (cleanWord || '').trim().toLowerCase();
    const voice = selectedVoice || DEFAULT_KOKORO_VOICE;

    let targetEmotion = (typeof maybeEmotion === 'string' && maybeEmotion.trim())
      ? maybeEmotion.trim()
      : (this.currentEmotion || DEFAULT_KOKORO_EMOTION);

    let targetSpeed = 1.0;
    if (typeof speedOrRate === 'number' && Number.isFinite(speedOrRate)) {
      targetSpeed = speedOrRate;
    } else if (typeof speedOrRate === 'string') {
      const trimmed = speedOrRate.trim();
      if (['articulate', 'energetic', 'natural'].includes(trimmed)) {
        targetEmotion = trimmed;
        targetSpeed = rateToKokoroSpeed('0%', targetEmotion);
      } else {
        targetSpeed = rateToKokoroSpeed(trimmed, targetEmotion);
      }
    } else {
      targetSpeed = rateToKokoroSpeed('0%', targetEmotion);
    }

    const cleanIpa = typeof ipa === 'string' ? ipa.trim() : '';
    const base = `kokoro:${voice}:${targetSpeed}:${targetEmotion}:${lower}`;
    return cleanIpa ? `${base}:${cleanIpa}` : base;
  }

  /**
   * Sinh giọng đọc cho một từ hoặc câu
   * @param {string} text - Từ cần đọc
   * @param {string} voice - ID giọng (af_bella, bf_emma)
   * @param {string|number} rateOrSpeed - Tốc độ đọc ('-20%', '0%', '+20%' hoặc 0.8..1.2)
   * @param {boolean} [isPrefetch=false] - Cờ đánh dấu yêu cầu từ hàng đợi prefetch ngầm
   * @param {string} [emotion=null] - Sắc thái (articulate | energetic | natural)
   * @param {string} [ipa=''] - Phiên âm IPA chuẩn Cambridge tùy chọn để truyền thẳng vào Kokoro
   * @returns {Promise<Blob>}
   */
  synthesize(text, voice = DEFAULT_KOKORO_VOICE, rateOrSpeed = '0%', isPrefetch = false, emotion = null, ipa = '') {
    const cleanWord = (text || '').trim();
    if (!cleanWord) {
      return Promise.reject(new Error('Văn bản rỗng'));
    }

    const cleanIpa = typeof ipa === 'string' ? ipa.trim() : '';
    const selectedVoice = this._resolveVoice(voice);
    const selectedEmotion = emotion || this.currentEmotion || DEFAULT_KOKORO_EMOTION;
    const numericSpeed = rateToKokoroSpeed(rateOrSpeed, selectedEmotion);
    const cacheKey = this._buildCacheKey(cleanWord, selectedVoice, numericSpeed, selectedEmotion, cleanIpa);

    // 1. In-Flight Request Deduplication: Nếu cùng cacheKey đang được sinh, trả về ngay Promise đang chạy
    if (this.inFlightPromises.has(cacheKey)) {
      const inFlightPromise = this.inFlightPromises.get(cacheKey);
      if (!isPrefetch) {
        this._activeUserRequests++;
        this._isUserRequestActive = true;
        inFlightPromise.finally(() => {
          this._activeUserRequests = Math.max(0, this._activeUserRequests - 1);
          this._isUserRequestActive = this._activeUserRequests > 0;
        });
      }
      return inFlightPromise;
    }

    // Nếu người dùng gọi trực tiếp (không phải prefetch ngầm), đặt cờ ưu tiên ngay lập tức
    if (!isPrefetch) {
      this._activeUserRequests++;
      this._isUserRequestActive = true;

      // Preemption: Nếu từ này đang nằm chờ trong hàng đợi prefetch ngầm, gỡ ra để ưu tiên sinh ngay lập tức
      const queueIdx = this._prefetchQueue.findIndex((item) => item.cacheKey === cacheKey);
      if (queueIdx !== -1) {
        this._prefetchQueue.splice(queueIdx, 1);
      }
    }

    const synthesisPromise = (async () => {
      try {
        // Kiểm tra IndexedDB xem máy người dùng đã có sẵn file audio này chưa (0ms)
        const cachedBlob = await getLocalAudio(cacheKey);
        if (cachedBlob) {
          this._emitWordSynthesized({ word: cleanWord, voice: selectedVoice, blob: cachedBlob, cacheKey, skipIdbSave: true });
          return cachedBlob;
        }

        // Đảm bảo model đã sẵn sàng
        if (this.status !== 'ready') {
          const loaded = await this.loadModel();
          if (loaded === false) {
            if (isPrefetch) return null;
            throw new Error('KOKORO_LOCAL_BLOCKED');
          }
        }

        let blob = null;

        if (this.worker) {
          const id = ++this._reqCounter;
          blob = await new Promise((resolve, reject) => {
            this.pendingRequests.set(id, { resolve, reject });
            this.worker.postMessage({
              id,
              type: 'generate',
              text: cleanWord,
              voice: selectedVoice,
              speed: numericSpeed,
              emotion: selectedEmotion,
              ...(cleanIpa ? { ipa: cleanIpa } : {}),
            });
          });
        } else {
          if (isPrefetch) return null;
          throw new Error('KOKORO_WORKER_UNAVAILABLE');
        }

        if (blob) {
          // Lưu lại vào IndexedDB vĩnh viễn (kèm cơ chế LRU bảo vệ bộ nhớ)
          saveLocalAudio(cacheKey, selectedVoice, cleanWord, blob).catch(() => {});
          this._emitWordSynthesized({ word: cleanWord, voice: selectedVoice, blob, cacheKey, skipIdbSave: true });
        }

        return blob;
      } finally {
        this.inFlightPromises.delete(cacheKey);
        if (!isPrefetch) {
          this._activeUserRequests = Math.max(0, this._activeUserRequests - 1);
          this._isUserRequestActive = this._activeUserRequests > 0;
        }
      }
    })();

    this.inFlightPromises.set(cacheKey, synthesisPromise);
    return synthesisPromise;
  }

  /**
   * Tạm dừng hàng đợi prefetch (khi người dùng thao tác nhanh)
   */
  pausePrefetch() {
    this._isPrefetchPaused = true;
  }

  /**
   * Tiếp tục hàng đợi prefetch
   */
  resumePrefetch() {
    this._isPrefetchPaused = false;
    if (!this._isPrefetching && this._prefetchQueue && this._prefetchQueue.length > 0) {
      this._drainDeferredWhilePaused = false;
      this._processPrefetchQueue();
    } else if (!this._isPrefetching && (!this._prefetchQueue || this._prefetchQueue.length === 0) && this._drainDeferredWhilePaused) {
      this._drainDeferredWhilePaused = false;
      this._emitQueueDrained();
    }
  }

  /**
   * Kiểm tra worker có đang bận xử lý request của user hoặc prefetch nhiều tác vụ không
   */
  isWorkerBusy() {
    return Boolean(this._isUserRequestActive || this._isPrefetching || (this._prefetchQueue && this._prefetchQueue.length > 1));
  }

  /**
   * Mục 43: text này có đang được worker sinh dở không (kể cả do prefetch ngầm)?
   * Xây cacheKey đúng từng bước như synthesize() để engine biết mà chờ luôn audio sắp xong,
   * thay vì hết timeout ngắn rồi rẽ sang Azure.
   */
  hasInFlightRequest(text, voice = DEFAULT_KOKORO_VOICE, rateOrSpeed = '0%', emotion = null, ipa = '') {
    const cleanWord = (text || '').trim();
    if (!cleanWord) return false;
    const selectedVoice = this._resolveVoice(voice);
    const selectedEmotion = emotion || this.currentEmotion || DEFAULT_KOKORO_EMOTION;
    const numericSpeed = rateToKokoroSpeed(rateOrSpeed, selectedEmotion);
    const cacheKey = this._buildCacheKey(cleanWord, selectedVoice, numericSpeed, selectedEmotion, ipa);
    return this.inFlightPromises.has(cacheKey);
  }

  /**
   * Mục 43: bỏ các mục prefetch ưu tiên thấp (tải lan liên bộ / pha 3) khỏi hàng đợi.
   * Chỉ đụng mục đang CHỜ, không đụng mục đang sinh dở và không đụng high/medium
   * (từ + ví dụ của các thẻ sắp học). Trả về số mục đã bỏ.
   */
  dropLowPriorityPrefetch() {
    if (!Array.isArray(this._prefetchQueue) || this._prefetchQueue.length === 0) return 0;
    const before = this._prefetchQueue.length;
    this._prefetchQueue = this._prefetchQueue.filter((item) => item && item.urgency !== 'low');
    return before - this._prefetchQueue.length;
  }

  /**
   * Xoá sạch toàn bộ hàng đợi prefetch (triệt tiêu Zombie Queue khi đổi bộ từ hoặc tắt Kokoro)
   */
  clearPrefetchQueue(options = {}) {
    const keepInFlight = Boolean(options && options.keepInFlight);
    if (!keepInFlight) {
      this._prefetchQueue = [];
    }
    this._drainDeferredWhilePaused = false;
    this._prefetchGen = (this._prefetchGen || 0) + 1;
  }

  /**
   * Dự đoán thông minh: Nạp trước âm thanh của danh sách từ vào IndexedDB trong nền.
   * Ưu tiên chính yếu theo từng thẻ: Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> ...
   * @param {Array<string|object>} words - Danh sách từ/câu cần nạp trước
   * @param {string} voice - ID giọng
   * @param {string|number} rateOrSpeed - Tốc độ đọc
   * @param {object} [options={}] - { isHeadword: boolean, reprioritizeWindow: boolean }
   */
  async prefetchWords(words, voice = DEFAULT_KOKORO_VOICE, rateOrSpeed = '0%', options = {}) {
    if (!Array.isArray(words) || words.length === 0) return 0;

    // Nếu model chưa tải xong mà người dùng đang ở chế độ tiết kiệm dữ liệu / mạng di động chưa xác nhận -> bỏ qua prefetch ngầm
    if (this.status !== 'ready' && this.isDataSaverOrMetered() && !this.hasConfirmedModelDownload()) {
      return 0;
    }

    const capturedGen = this._prefetchGen || 0;
    const task = this._prefetchChain.then(() =>
      this._enqueuePrefetchWords(words, voice, rateOrSpeed, options, capturedGen)
    );
    this._prefetchChain = task.catch(() => {});
    return task;
  }

  async _enqueuePrefetchWords(words, voice = DEFAULT_KOKORO_VOICE, rateOrSpeed = '0%', options = {}, capturedGen = 0) {
    if ((this._prefetchGen || 0) !== capturedGen) return 0;

    const selectedVoice = this._resolveVoice(voice);
    const selectedEmotion = options.emotion || this.currentEmotion || DEFAULT_KOKORO_EMOTION;
    const numericSpeed = rateToKokoroSpeed(rateOrSpeed, selectedEmotion);
    const defaultIsHeadword = options.isHeadword ?? true;
    let enqueuedCount = 0;
    let enqueuedHeadwordCount = 0;
    const uncachedCardRanks = new Map();

    // Khi trượt cửa sổ sang thẻ mới, hạ cấp các mục cũ trong hàng đợi xuống 'low' để nhường quyền ưu tiên cho thẻ đang mở
    // Prefetch v2 (freezeOrder): thứ tự đã được planner tính 1 lần và đóng băng — không hạ cấp, không sắp xếp lại.
    if (!options.freezeOrder && options.reprioritizeWindow && this._prefetchQueue.length > 0) {
      for (const existingItem of this._prefetchQueue) {
        existingItem.urgency = 'low';
      }
    }

    const getUrgencyWeight = (it) => {
      if (it.urgency === 'high') return 3;
      if (it.urgency === 'medium') return 2;
      if (it.urgency === 'low' && it.cardIndex !== undefined) return 1;
      return it.isHeadword ? 1 : 0;
    };

    for (let i = 0; i < words.length; i++) {
      if ((this._prefetchGen || 0) !== capturedGen) return 0;
      const itemWord = words[i];
      const cleanWord = (typeof itemWord === 'object' && itemWord !== null ? itemWord.word || itemWord.text : itemWord || '').trim();
      if (!cleanWord) continue;
      const cacheKey = this._buildCacheKey(cleanWord, selectedVoice, numericSpeed, selectedEmotion);
      const isHeadword = (typeof itemWord === 'object' && itemWord !== null && typeof itemWord.isHeadword === 'boolean')
        ? itemWord.isHeadword
        : defaultIsHeadword;
      const cardIndex = (typeof itemWord === 'object' && itemWord !== null && typeof itemWord.cardIndex === 'number')
        ? itemWord.cardIndex
        : undefined;

      // Bỏ qua nếu IndexedDB đã có (kiểm tra readonly cực nhanh, không ghi đĩa) hoặc đang in-flight
      const existing = await hasLocalAudio(cacheKey);
      if ((this._prefetchGen || 0) !== capturedGen) return 0;
      if (existing || this.inFlightPromises.has(cacheKey)) {
        continue;
      }

      let itemUrgency;
      if (typeof itemWord === 'object' && itemWord !== null && itemWord.urgency) {
        itemUrgency = itemWord.urgency;
      } else if (options.urgency) {
        itemUrgency = options.urgency;
      } else if (cardIndex !== undefined) {
        if (!uncachedCardRanks.has(cardIndex)) {
          uncachedCardRanks.set(cardIndex, uncachedCardRanks.size);
        }
        const cardRank = uncachedCardRanks.get(cardIndex);
        itemUrgency = cardRank === 0 ? 'high' : cardRank === 1 ? 'medium' : 'low';
      } else {
        itemUrgency = isHeadword
          ? (enqueuedHeadwordCount === 0 ? 'high' : enqueuedHeadwordCount === 1 ? 'medium' : 'low')
          : 'low';
        if (isHeadword) enqueuedHeadwordCount++;
      }

      const existingQueueIdx = this._prefetchQueue.findIndex((item) => item.cacheKey === cacheKey);
      if (existingQueueIdx !== -1) {
        if (!options.freezeOrder && options.reprioritizeWindow) {
          this._prefetchQueue.splice(existingQueueIdx, 1);
        } else {
          continue;
        }
      }

      const queueItem = {
        word: cleanWord,
        voice: selectedVoice,
        speed: rateOrSpeed,
        cacheKey,
        emotion: selectedEmotion,
        isHeadword,
        cardIndex,
        urgency: itemUrgency,
        // Prefetch v2: độ trễ riêng do planner gán (ms, tính từ lúc gen XONG mục này).
        // Có delayMs thì _processPrefetchQueue dùng thẳng, bỏ qua throttle theo urgency.
        delayMs: (typeof itemWord === 'object' && itemWord !== null && typeof itemWord.delayMs === 'number')
          ? itemWord.delayMs
          : (typeof options.delayMs === 'number' ? options.delayMs : undefined),
      };

      if (options.freezeOrder) {
        // Prefetch v2: giữ nguyên thứ tự planner đã tính — chỉ nối đuôi, không chèn theo trọng số.
        this._prefetchQueue.push(queueItem);
      } else {
        const itemWeight = getUrgencyWeight(queueItem);
        const lowerIdx = this._prefetchQueue.findIndex((it) => getUrgencyWeight(it) < itemWeight);
        if (lowerIdx !== -1) {
          this._prefetchQueue.splice(lowerIdx, 0, queueItem);
        } else {
          this._prefetchQueue.push(queueItem);
        }
      }
      enqueuedCount++;
    }

    if ((this._prefetchGen || 0) !== capturedGen) return 0;
    this._processPrefetchQueue();
    return enqueuedCount;
  }

  /**
   * Nạp trước theo thứ tự ưu tiên chính yếu: Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> ...
   * Hoàn tất trọn vẹn Từ + Ví dụ của thẻ hiện tại rồi mới bước sang thẻ kế tiếp.
   */
  async prefetchWordsPriority(headwords = [], examples = [], voice = DEFAULT_KOKORO_VOICE, rateOrSpeed = '0%', options = {}) {
    const pairedItems = [];

    if (Array.isArray(options.cardPairs) && options.cardPairs.length > 0) {
      for (let cardIdx = 0; cardIdx < options.cardPairs.length; cardIdx++) {
        const pair = options.cardPairs[cardIdx];
        if (!pair) continue;
        const hws = Array.isArray(pair.headwords) ? pair.headwords : [];
        const exs = Array.isArray(pair.examples) ? pair.examples : [];
        for (const hw of hws) {
          if (hw && String(hw).trim()) {
            pairedItems.push({
              word: String(hw).trim(),
              isHeadword: true,
              cardIndex: cardIdx,
              urgency: options.urgency,
              delayMs: typeof pair.delayMs === 'number' ? pair.delayMs : options.delayMs,
            });
          }
        }
        for (const ex of exs) {
          if (ex && String(ex).trim()) {
            pairedItems.push({
              word: String(ex).trim(),
              isHeadword: false,
              cardIndex: cardIdx,
              urgency: options.urgency || options.exampleUrgency,
              delayMs: typeof pair.delayMs === 'number' ? pair.delayMs : options.delayMs,
            });
          }
        }
      }
    } else {
      const hws = Array.isArray(headwords) ? headwords : [];
      const exs = Array.isArray(examples) ? examples : [];
      const maxLen = Math.max(hws.length, exs.length);
      for (let i = 0; i < maxLen; i++) {
        if (i < hws.length && hws[i] && String(hws[i]).trim()) {
          pairedItems.push({
            word: String(hws[i]).trim(),
            isHeadword: true,
            cardIndex: i,
            urgency: options.urgency,
            delayMs: options.delayMs,
          });
        }
        if (i < exs.length && exs[i] && String(exs[i]).trim()) {
          pairedItems.push({
            word: String(exs[i]).trim(),
            isHeadword: false,
            cardIndex: i,
            urgency: options.urgency || options.exampleUrgency,
            delayMs: options.delayMs,
          });
        }
      }
    }

    if (pairedItems.length === 0) return 0;
    return this.prefetchWords(pairedItems, voice, rateOrSpeed, options);
  }

  async _processPrefetchQueue() {
    if (this._isPrefetching || this._prefetchQueue.length === 0 || this._isPrefetchPaused) return;
    this._isPrefetching = true;
    const currentGen = this._prefetchGen || 0;

    try {
      while (this._prefetchQueue.length > 0) {
        if (this._isPrefetchPaused || (this._prefetchGen && this._prefetchGen !== currentGen)) {
          break;
        }

        // Vòng lặp prefetch ngầm nhường khi người dùng có thao tác click trực tiếp
        if (this._isUserRequestActive) {
          await new Promise((r) => setTimeout(r, this._priorityYieldDelayMs));
          continue;
        }

        const item = this._prefetchQueue.shift();
        if (!item) continue;
        try {
          // Gọi synthesize với cờ isPrefetch = true để không chiếm quyền ưu tiên của user
          await this.synthesize(item.word, item.voice, item.speed, true, item.emotion);
        } catch (err) {
          console.warn(`Smart prefetch failed for "${item.word}":`, err);
        }

        if (this._prefetchGen && this._prefetchGen !== currentGen) {
          break;
        }

        // Adaptive Throttling (độ trễ luôn tính từ lúc gen XONG mục này):
        // - Prefetch v2: item có delayMs riêng (planner đã gán theo pha/khoảng cách dẫn trước) -> dùng thẳng.
        // - high urgency (thẻ kế tiếp N+1): 0ms delay (sinh tức thì liên tiếp)
        // - medium urgency (thẻ N+2): 200ms delay
        // - low urgency (ví dụ, thẻ 4+, nền): _throttleDelayMs (1000ms desktop / 1200ms mobile) để giữ mát thiết bị
        let delayMs = this._throttleDelayMs;
        if (typeof item.delayMs === 'number') {
          delayMs = item.delayMs;
        } else if (item.urgency === 'high') {
          delayMs = 0;
        } else if (item.urgency === 'medium') {
          delayMs = 200;
        } else if (item.urgency === 'low') {
          delayMs = this._throttleDelayMs;
        }

        // Luôn yield macrotask (kể cả delayMs = 0) để browser kịp paint giữa các item
        await new Promise((r) => setTimeout(r, delayMs));
      }
    } finally {
      this._isPrefetching = false;
      if (this._prefetchQueue.length === 0) {
        if (!this._isPrefetchPaused) {
          this._drainDeferredWhilePaused = false;
          this._emitQueueDrained();
        } else {
          this._drainDeferredWhilePaused = true;
        }
      } else if (this._prefetchQueue.length > 0 && !this._isPrefetchPaused) {
        // Tự động kích hoạt cho generation mới nếu hàng đợi vừa được nạp bộ từ mới
        this._drainDeferredWhilePaused = false;
        this._processPrefetchQueue();
      }
    }
  }

  async getStats() {
    return getLocalAudioStats();
  }

  async clearCache() {
    return clearLocalAudioCache();
  }

  /**
   * Xóa vĩnh viễn file mô hình AI trong Cache Storage của trình duyệt và thu hồi RAM
   */
  async deleteModelCache() {
    this.unload();
    resetKokoroCrashCount();
    this._initFailed = false;
    this.error = null;
    this.status = 'idle';
    this.progress = null;
    this.setModelDownloadConfirmed(false);
    this._notify();
    let deletedAny = false;
    if (typeof caches !== 'undefined') {
      try {
        const toDelete = new Set(['transformers-cache', 'kokoro-voices']);
        if (typeof caches.keys === 'function') {
          const keys = await caches.keys();
          for (const key of keys) {
            if (/transformers|kokoro|onnx/i.test(key)) {
              toDelete.add(key);
            }
          }
        }
        for (const name of toDelete) {
          try {
            const res = await caches.delete(name);
            if (res) deletedAny = true;
          } catch (_) {}
        }
      } catch (_) {}
    }
    return deletedAny;
  }
}

export const kokoroClient = new KokoroClient();
