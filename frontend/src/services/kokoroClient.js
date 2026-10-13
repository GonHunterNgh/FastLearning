/**
 * kokoroClient.js
 * 
 * Client Bridge kết nối giao diện React với Kokoro Web Worker & Local Storage:
 * 1. Quản lý trạng thái khởi tạo model: idle -> loading (kèm % tiến trình) -> ready -> error.
 * 2. Kết hợp với localAudioStorage: Trước khi gen từ mới, kiểm tra IndexedDB trước.
 * 3. Hỗ trợ hàng đợi yêu cầu (Request Queue) và cơ chế tải trước (Smart Prefetch).
 * 4. Fallback in-thread an toàn nếu Web Worker bị chặn môi trường.
 */

import { getLocalAudio, saveLocalAudio, requestPersistentStorage, getLocalAudioStats, clearLocalAudioCache } from './localAudioStorage.js';

export const KOKORO_VOICES = [
  { id: 'bf_emma', label: '🇬🇧 Emma (Nữ Anh - Thanh lịch)', lang: 'en-gb', gender: 'female' },
  { id: 'bm_george', label: '🇬🇧 George (Nam Anh - Trầm ấm)', lang: 'en-gb', gender: 'male' },
  { id: 'af_heart', label: '🇺🇸 Heart (Nữ Mỹ - Chuẩn Studio)', lang: 'en-us', gender: 'female' },
  { id: 'am_adam', label: '🇺🇸 Adam (Nam Mỹ - Rõ âm)', lang: 'en-us', gender: 'male' },
];

export const DEFAULT_KOKORO_VOICE = 'bf_emma';

class KokoroClient {
  constructor() {
    this.worker = null;
    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    this.progress = null; // { progress, loaded, total }
    this.error = null;
    this.subscribers = new Set();
    this.pendingRequests = new Map();
    this._reqCounter = 0;
    this._fallbackInstance = null;
    this._prefetchQueue = [];
    this._isPrefetching = false;
  }

  isSupported() {
    return (
      typeof window !== 'undefined' &&
      typeof WebAssembly !== 'undefined'
    );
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
        const { id, type, progress, blob, error } = e.data || {};

        if (type === 'progress') {
          this.progress = progress;
          this._notify();
          return;
        }

        if (type === 'init_done') {
          this.status = 'ready';
          this.progress = null;
          this.error = null;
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
            this.status = 'error';
            this.error = error;
            this._notify();
          }
        }
      };

      this.worker.onerror = (err) => {
        console.warn('Kokoro worker uncaught error, will fallback to in-thread:', err);
        this.worker = null;
      };

      return this.worker;
    } catch (err) {
      console.warn('Could not spawn Kokoro worker, falling back to in-thread:', err);
      this.worker = null;
      return null;
    }
  }

  /**
   * Fallback in-thread nếu Worker bị chặn
   */
  async _getInThreadInstance() {
    if (this._fallbackInstance) return this._fallbackInstance;
    const { KokoroTTS } = await import('kokoro-js');
    this._fallbackInstance = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
      dtype: 'q8',
      progress_callback: (p) => {
        this.progress = p;
        this._notify();
      },
    });
    return this._fallbackInstance;
  }

  /**
   * Tải trước model nếu chưa sẵn sàng
   */
  async loadModel() {
    if (this.status === 'ready') return true;
    if (this.status === 'loading') {
      return new Promise((resolve, reject) => {
        const unsub = this.subscribe((state) => {
          if (state.status === 'ready') {
            unsub();
            resolve(true);
          } else if (state.status === 'error') {
            unsub();
            reject(new Error(state.error || 'Tải model thất bại'));
          }
        });
      });
    }

    this.status = 'loading';
    this.error = null;
    this._notify();

    // Xin cấp quyền persistent storage một lần khi người dùng bắt đầu dùng Kokoro
    requestPersistentStorage().catch(() => {});

    const worker = this._ensureWorker();
    if (worker) {
      const id = ++this._reqCounter;
      return new Promise((resolve, reject) => {
        this.pendingRequests.set(id, { resolve, reject });
        worker.postMessage({ id, type: 'init' });
      });
    }

    // In-thread fallback
    try {
      await this._getInThreadInstance();
      this.status = 'ready';
      this.progress = null;
      this._notify();
      return true;
    } catch (err) {
      this.status = 'error';
      this.error = err.message || String(err);
      this._notify();
      throw err;
    }
  }

  /**
   * Sinh giọng đọc cho một từ hoặc câu
   * @param {string} text - Từ cần đọc
   * @param {string} voice - ID giọng (bf_emma, af_heart, ...)
   * @returns {Promise<Blob>}
   */
  async synthesize(text, voice = DEFAULT_KOKORO_VOICE) {
    const cleanWord = (text || '').trim();
    if (!cleanWord) {
      throw new Error('Văn bản rỗng');
    }

    const selectedVoice = voice || DEFAULT_KOKORO_VOICE;
    const cacheKey = `kokoro:${selectedVoice}:${cleanWord.toLowerCase()}`;

    // 1. Kiểm tra IndexedDB xem máy người dùng đã có sẵn file audio này chưa (0ms)
    const cachedBlob = await getLocalAudio(cacheKey);
    if (cachedBlob) {
      return cachedBlob;
    }

    // 2. Nếu chưa có, đảm bảo model đã sẵn sàng
    if (this.status !== 'ready') {
      await this.loadModel();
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
        });
      });
    } else {
      // In-thread fallback
      const tts = await this._getInThreadInstance();
      const audio = await tts.generate(cleanWord, { voice: selectedVoice });
      blob = audio.toBlob();
    }

    // 3. Lưu lại vào IndexedDB vĩnh viễn (kèm cơ chế LRU bảo vệ bộ nhớ)
    saveLocalAudio(cacheKey, selectedVoice, cleanWord, blob).catch(() => {});

    return blob;
  }

  /**
   * Dự đoán thông minh: Nạp trước âm thanh của danh sách từ vào IndexedDB trong nền
   * @param {string[]} words - Danh sách từ cần nạp trước (ví dụ 2-3 từ tiếp theo)
   * @param {string} voice - ID giọng
   */
  async prefetchWords(words, voice = DEFAULT_KOKORO_VOICE) {
    if (!Array.isArray(words) || words.length === 0) return;

    for (const w of words) {
      const cleanWord = (w || '').trim();
      if (!cleanWord) continue;
      const cacheKey = `kokoro:${voice}:${cleanWord.toLowerCase()}`;
      
      // Bỏ qua nếu IndexedDB đã có
      const existing = await getLocalAudio(cacheKey);
      if (!existing && !this._prefetchQueue.some(item => item.cacheKey === cacheKey)) {
        this._prefetchQueue.push({ word: cleanWord, voice, cacheKey });
      }
    }

    this._processPrefetchQueue();
  }

  async _processPrefetchQueue() {
    if (this._isPrefetching || this._prefetchQueue.length === 0) return;
    this._isPrefetching = true;

    try {
      while (this._prefetchQueue.length > 0) {
        const item = this._prefetchQueue.shift();
        try {
          await this.synthesize(item.word, item.voice);
        } catch (err) {
          console.warn(`Smart prefetch failed for "${item.word}":`, err);
        }
        // Nghỉ nhẹ 50ms giữa các từ để nhường CPU cho giao diện
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      this._isPrefetching = false;
    }
  }

  async getStats() {
    return getLocalAudioStats();
  }

  async clearCache() {
    return clearLocalAudioCache();
  }
}

export const kokoroClient = new KokoroClient();
