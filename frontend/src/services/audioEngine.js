import { createLruCache } from './lruCache.js';
import { parseCardTerm, cleanTextForTTS } from './termParser.js';
import { getAppSettings } from './storage.js';

/**
 * Deep AudioEngine Module
 * 
 * Hợp nhất toàn bộ các tầng xử lý âm thanh:
 * 1. WebAudio Context lifecycle, resume & silent buffer prewarm cho iOS Safari.
 * 2. Tier-1 LRU Blob Cache (tối đa 60 items) + in-memory AudioBuffer decode cache.
 * 3. Chống gửi request trùng lặp concurrent (in-flight request deduplication).
 * 4. Tự động làm sạch POS tag & bảo đảm SSML Parity.
 * 5. Cơ chế tải trước trượt (10-word sliding window) & thử giọng đọc (3-word trial mode).
 */
export class AudioEngine {
  constructor(options = {}) {
    this.maxCacheSize = options.maxCacheSize || 60;
    this.blobCache = createLruCache(this.maxCacheSize, (evictedUrl) => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(evictedUrl);
        } catch (_) {}
      }
    });

    this.audioBufferCache = createLruCache(this.maxCacheSize);
    this.inFlightAudioPromises = new Map();
    this.prefetchedCacheKeys = new Set();
    this.serverPrefetchedKeys = new Set();

    this.AudioContextClass = options.AudioContextClass || (
      typeof window !== 'undefined'
        ? window.AudioContext || window.webkitAudioContext
        : null
    );
    this.audioCtx = null;
    this.currentSourceNode = null;
    this.currentAudioElement = null;
    this.currentPlaybackResolve = null;

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechVoice || 'en-GB-SoniaNeural';
    this.activeRate = settings.speechRate || '0%';

    // Sliding window state
    this.cards = [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;

    // Gắn listener auto-unlock khi ở trên browser
    if (typeof window !== 'undefined') {
      this.initAutoUnlock();
    }
  }

  // --- 1. WebAudio Lifecycle & Prewarm ---

  getOrCreateAudioContext() {
    if (this.audioCtx) return this.audioCtx;
    const AudioCtx = this.AudioContextClass || (
      typeof window !== 'undefined'
        ? (window.AudioContext || window.webkitAudioContext)
        : null
    );
    if (AudioCtx) {
      try {
        this.audioCtx = new AudioCtx();
      } catch (e) {
        console.warn('AudioContext creation failed:', e);
      }
    }
    return this.audioCtx;
  }

  prewarm() {
    try {
      const ctx = this.getOrCreateAudioContext();
      if (!ctx) return null;

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch((err) => {
          console.warn('AudioContext resume failed in prewarm:', err);
        });
      }

      // Phát silent buffer cực ngắn (1 sample) để iOS Safari giữ kênh WebAudio running
      if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
        const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
      }
      return ctx;
    } catch (err) {
      console.warn('Audio prewarm silent buffer failed:', err);
      return null;
    }
  }

  initAutoUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      try {
        this.prewarm();
      } catch (_) {}
      if (this.audioCtx && this.audioCtx.state === 'running') {
        window.removeEventListener('click', unlock, true);
        window.removeEventListener('touchstart', unlock, true);
        window.removeEventListener('touchend', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };
    window.addEventListener('click', unlock, true);
    window.addEventListener('touchstart', unlock, true);
    window.addEventListener('touchend', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  // --- 2. Voice & Cache Key Helpers ---

  setVoice(voice) {
    if (typeof voice === 'string' && voice.trim()) {
      this.activeVoice = voice.trim();
    }
  }

  getVoice() {
    return this.activeVoice;
  }

  getCacheKey(text, voice = this.activeVoice, rate = this.activeRate) {
    const cleanStr = (text || '').trim().toLowerCase();
    return `${cleanStr}__${voice}__${rate}`;
  }

  // --- 3. Text & Card Extraction ---

  extractWords(card) {
    if (!card) return [];
    const term = typeof card === 'string' ? card : card.term;
    if (!term || typeof term !== 'string' || !term.trim()) return [];

    const parsed = parseCardTerm(term);
    const out = [];
    const push = (val) => {
      const v = (val || '').trim();
      if (v && !out.includes(v)) out.push(v);
    };
    if (parsed.cleanWord) push(parsed.cleanWord);

    const rawExamples = [parsed.exampleText, typeof card === 'object' ? card.example : null];
    for (const ex of rawExamples) {
      if (ex && typeof ex === 'string') {
        const cleanEx = cleanTextForTTS(ex);
        if (cleanEx) push(cleanEx);
      }
    }
    return out;
  }

  extractWordsForCards(cards) {
    const out = [];
    if (!Array.isArray(cards)) return out;
    for (const card of cards) {
      for (const word of this.extractWords(card)) {
        if (!out.includes(word)) out.push(word);
      }
    }
    return out;
  }

  // --- 4. Prefetch Subsystem ---

  async prefetchAudioBatch(rawWords, customOptions = {}) {
    if (!Array.isArray(rawWords) || rawWords.length === 0) return;

    this.prewarm();

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const voice = customOptions.voice || settings.speechVoice || this.activeVoice;
    const rate = customOptions.rate || settings.speechRate || this.activeRate;

    const candidateItems = [];
    const seenKeys = new Set();

    for (const raw of rawWords) {
      const text = cleanTextForTTS(raw);
      if (!text || !text.trim()) continue;
      const cleanStr = text.trim();
      const key = this.getCacheKey(cleanStr, voice, rate);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidateItems.push({ text: cleanStr, key });
      }
    }

    if (candidateItems.length === 0) return;

    candidateItems.forEach((item) => this.prefetchedCacheKeys.add(item.key));

    const serverWordsToFetch = candidateItems.filter(
      (item) => !this.serverPrefetchedKeys.has(item.key)
    );

    if (serverWordsToFetch.length > 0) {
      serverWordsToFetch.forEach((item) => this.serverPrefetchedKeys.add(item.key));

      const payload = {
        words: serverWordsToFetch.map((item) => item.text),
        voice,
        rate,
      };
      if (settings.speechKey) payload.speech_key = settings.speechKey;
      if (settings.speechRegion) payload.speech_region = settings.speechRegion;

      const headers = { 'Content-Type': 'application/json' };
      if (typeof localStorage !== 'undefined') {
        const token = localStorage.getItem('quizfast_token_v1');
        if (token) headers['Authorization'] = `Bearer ${token}`;
      }

      try {
        await fetch('/api/tts/prefetch', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
      } catch (e) {
        console.warn('AudioEngine prefetchAudioBatch failed:', e);
      }
    }
  }

  async prefetchCardsNow(cards, voice = this.activeVoice) {
    if (!Array.isArray(cards) || cards.length === 0) return;
    const words = this.extractWordsForCards(cards);
    if (words.length === 0) return;
    return this.prefetchAudioBatch(words, { voice });
  }

  setCards(cards) {
    this.cards = Array.isArray(cards) ? cards : [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechVoice || this.activeVoice;
    this.prefetchCurrentWindow();
  }

  onCardChange(newIndex) {
    if (typeof newIndex !== 'number' || newIndex < 0) return;
    if (newIndex === this.currentIndex && this.cards.length > 0) return;

    this.currentIndex = newIndex;

    if (this.isTrialMode) {
      if (newIndex < this.trialBaseIndex) {
        this.trialBaseIndex = newIndex;
      } else if (newIndex - this.trialBaseIndex >= 2) {
        this.isTrialMode = false;
        this.prefetchCurrentWindow();
      }
    } else {
      this.prefetchCurrentWindow();
    }
  }

  onVoiceChanged(newVoice, currentCardIndex = this.currentIndex) {
    if (!newVoice || typeof newVoice !== 'string') return;
    const cleanVoice = newVoice.trim();
    if (cleanVoice === this.activeVoice && !this.isTrialMode) return;

    const targetIndex = typeof currentCardIndex === 'number' && currentCardIndex >= 0
      ? currentCardIndex
      : this.currentIndex;

    this.activeVoice = cleanVoice;
    this.currentIndex = targetIndex;
    this.isTrialMode = true;
    this.trialBaseIndex = targetIndex;
    this.prefetchTrialWindow();
  }

  onVoiceChange(newVoice, currentCardIndex = this.currentIndex) {
    return this.onVoiceChanged(newVoice, currentCardIndex);
  }

  prefetchCurrentWindow() {
    if (!this.cards || this.cards.length === 0) return;
    const windowCards = this.cards.slice(this.currentIndex, this.currentIndex + 10);
    this.prefetchCardsNow(windowCards, this.activeVoice);
  }

  prefetchTrialWindow() {
    if (!this.cards || this.cards.length === 0) return;
    const trialCards = this.cards.slice(this.trialBaseIndex, this.trialBaseIndex + 3);
    this.prefetchCardsNow(trialCards, this.activeVoice);
  }

  // --- 5. Playback Subsystem ---

  stop() {
    if (this.currentPlaybackResolve) {
      const res = this.currentPlaybackResolve;
      this.currentPlaybackResolve = null;
      res();
    }
    if (this.currentSourceNode) {
      try {
        this.currentSourceNode.stop();
        this.currentSourceNode.disconnect();
      } catch (_) {}
      this.currentSourceNode = null;
    }
    if (this.currentAudioElement) {
      try {
        this.currentAudioElement.pause();
        this.currentAudioElement.currentTime = 0;
      } catch (_) {}
      this.currentAudioElement = null;
    }
  }

  async play(cardOrText, customOptions = {}) {
    let rawText = '';
    if (typeof cardOrText === 'string') {
      rawText = cardOrText;
    } else if (cardOrText && typeof cardOrText === 'object') {
      const words = this.extractWords(cardOrText);
      rawText = words[0] || cardOrText.term || '';
    }

    const text = cleanTextForTTS(rawText);
    if (!text || !text.trim()) return;

    const audioCtx = this.getOrCreateAudioContext();
    // Tự động kích hoạt resume nếu context bị suspended (do autoplay policy hoặc màn hình tắt)
    if (audioCtx && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      try {
        await audioCtx.resume();
      } catch (_) {}
    }

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const voice = customOptions.voice || settings.speechVoice || this.activeVoice;
    const rate = customOptions.rate || settings.speechRate || this.activeRate;
    const cacheKey = this.getCacheKey(text, voice, rate);

    this.stop();

    // 1. Kiểm tra AudioBuffer giải mã sẵn trong memory cho WebAudio phát 0ms
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      return new Promise((resolve) => {
        try {
          const source = audioCtx.createBufferSource();
          source.buffer = this.audioBufferCache.get(cacheKey);
          source.connect(audioCtx.destination);
          this.currentSourceNode = source;
          this.currentPlaybackResolve = resolve;
          source.onended = () => {
            if (this.currentSourceNode === source) this.currentSourceNode = null;
            if (this.currentPlaybackResolve === resolve) {
              this.currentPlaybackResolve = null;
              resolve();
            }
          };
          source.start(0);
        } catch (err) {
          console.warn('WebAudio buffer playback failed, falling back:', err);
          if (this.currentPlaybackResolve === resolve) this.currentPlaybackResolve = null;
          resolve();
        }
      });
    }

    let audioUrl = this.blobCache.get(cacheKey);

    // 2. Chống lặp request concurrent nếu đang fetch dở
    if (!audioUrl && this.inFlightAudioPromises.has(cacheKey)) {
      try {
        audioUrl = await this.inFlightAudioPromises.get(cacheKey);
      } catch (e) {
        console.warn('In-flight audio wait failed:', e);
      }
    }

    // 3. Nếu chưa có trong cache -> gọi API /api/tts
    if (!audioUrl) {
      const fetchPromise = (async () => {
        const payload = {
          text: text.trim(),
          voice,
          rate,
        };
        if (settings.speechKey) payload.speech_key = settings.speechKey;
        if (settings.speechRegion) payload.speech_region = settings.speechRegion;

        const headers = { 'Content-Type': 'application/json' };
        if (typeof localStorage !== 'undefined') {
          const token = localStorage.getItem('quizfast_token_v1');
          if (token) headers['Authorization'] = `Bearer ${token}`;
        }

        const response = await fetch('/api/tts', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });

        if (!response.ok) {
          const err = await response.json().catch(() => ({ detail: 'Lỗi phát âm' }));
          throw new Error(err.detail || `Lỗi âm thanh (${response.status})`);
        }

        const arrayBuffer = await response.arrayBuffer();

        if (audioCtx && typeof audioCtx.decodeAudioData === 'function') {
          try {
            const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
            this.audioBufferCache.set(cacheKey, decoded);
          } catch (decodeErr) {
            console.warn('AudioContext decodeAudioData error:', decodeErr);
          }
        }

        // Luôn lưu Blob URL vào LRU cache để bảo đảm HTML5 fallback không bao giờ bị hụt URL
        let createdUrl = null;
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
          const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
          createdUrl = URL.createObjectURL(blob);
          this.blobCache.set(cacheKey, createdUrl);
        }
        this.prefetchedCacheKeys.add(cacheKey);
        return createdUrl;
      })();

      this.inFlightAudioPromises.set(cacheKey, fetchPromise);
      try {
        audioUrl = await fetchPromise;
      } finally {
        this.inFlightAudioPromises.delete(cacheKey);
      }
    }

    // 4. Ưu tiên Web Audio nếu buffer đã sẵn sàng
    if (audioCtx && audioCtx.state !== 'running' && this.audioBufferCache.has(cacheKey)) {
      try {
        await audioCtx.resume();
      } catch (_) {}
    }

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      return new Promise((resolve, reject) => {
        try {
          const source = audioCtx.createBufferSource();
          source.buffer = this.audioBufferCache.get(cacheKey);
          source.connect(audioCtx.destination);
          this.currentSourceNode = source;
          this.currentPlaybackResolve = resolve;
          source.onended = () => {
            if (this.currentSourceNode === source) this.currentSourceNode = null;
            if (this.currentPlaybackResolve === resolve) {
              this.currentPlaybackResolve = null;
              resolve();
            }
          };
          source.start(0);
        } catch (err) {
          if (this.currentPlaybackResolve === resolve) this.currentPlaybackResolve = null;
          if (audioUrl) {
            this.fallbackHTML5Play(audioUrl).then(resolve).catch(reject);
          } else {
            resolve();
          }
        }
      });
    }

    // 5. Fallback HTML5 Audio Element
    if (!audioUrl) return;
    return this.fallbackHTML5Play(audioUrl);
  }

  fallbackHTML5Play(audioUrl) {
    if (typeof Audio === 'undefined') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const audio = new Audio(audioUrl);
      this.currentAudioElement = audio;
      this.currentPlaybackResolve = resolve;

      audio.onended = () => {
        if (this.currentAudioElement === audio) this.currentAudioElement = null;
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          resolve();
        }
      };
      audio.onerror = (e) => {
        if (this.currentAudioElement === audio) this.currentAudioElement = null;
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          reject(new Error('HTML5 Audio failed to load media source'));
        }
      };

      audio.play().catch((err) => {
        if (this.currentAudioElement === audio) this.currentAudioElement = null;
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          reject(err);
        }
      });
    });
  }

  // --- 6. State Snapshot ---

  getState() {
    return {
      activeVoice: this.activeVoice,
      activeRate: this.activeRate,
      cacheSize: this.blobCache.size,
      bufferCacheSize: this.audioBufferCache.size,
      maxCacheSize: this.maxCacheSize,
      currentIndex: this.currentIndex,
      isTrialMode: this.isTrialMode,
      trialBaseIndex: this.trialBaseIndex,
      cardCount: this.cards.length,
    };
  }
}

export const audioEngine = new AudioEngine();
