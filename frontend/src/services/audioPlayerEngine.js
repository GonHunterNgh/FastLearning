import { playAudio, stopAudio } from './api.js';
import { getAuthToken } from './auth.js';
import {
  parseCardTerm,
  parseDefinitionContent,
  cleanTextForTTS,
  cleanExampleForTTS,
} from './termParser.js';
import { getTargetSpellingWord } from './spellingEngine.js';
import { audioEngine } from './audioEngine.js';

/**
 * Trích xuất câu ví dụ từ card hoặc term
 */
export function getCardExampleSentence(card) {
  if (!card) return '';
  if (card.example && card.example.trim()) {
    return cleanExampleForTTS(card.example.trim());
  }
  if (card.example_en && card.example_en.trim()) {
    return cleanExampleForTTS(card.example_en.trim());
  }
  const parsed = parseCardTerm(card.term || '');
  if (parsed.exampleText) {
    return cleanExampleForTTS(parsed.exampleText);
  }
  if (typeof card.definition === 'string' && card.definition.trim()) {
    const parsedDef = parseDefinitionContent(card.definition, card.term || '');
    if (parsedDef.exampleText) {
      return cleanExampleForTTS(parsedDef.exampleText);
    }
  }
  return '';
}

/**
 * Trích xuất từ vựng chính (Headword) tiếng Anh
 */
export function getCardHeadword(card) {
  if (!card) return '';
  const term = typeof card === 'string' ? card : card.term;
  if (!term) return '';
  const parsed = parseCardTerm(term);
  return parsed.cleanWord || getTargetSpellingWord(term) || cleanTextForTTS(term);
}

/**
 * Trích xuất nghĩa tiếng Việt sạch để phát âm trong Active-Recall Audio Mode
 */
export function getCardVietnameseMeaning(card) {
  if (!card || typeof card !== 'object') return '';
  if (typeof card.short_meaning_vi === 'string' && card.short_meaning_vi.trim()) {
    return card.short_meaning_vi.trim();
  }
  if (typeof card.meaning_vi === 'string' && card.meaning_vi.trim()) {
    return card.meaning_vi.trim();
  }
  const rawDef = typeof card.definition === 'string' ? card.definition.trim() : '';
  if (!rawDef) return '';
  const parsed = parseDefinitionContent(rawDef, card.term || '');
  return (parsed.cleanDef || rawDef).trim();
}

const MEDIA_SESSION_ACTIONS = ['play', 'pause', 'nexttrack', 'previoustrack', 'stop'];
const SPEAK_VI_STORAGE_KEY = 'quizfast_handsfree_speak_vi_v1';
const VI_BLOB_CACHE_MAX = 40;

function readSpeakMeaningPref() {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(SPEAK_VI_STORAGE_KEY);
    if (raw === 'false') return false;
  } catch (_) {}
  return true;
}

export class AudioPlayerEngine {
  constructor() {
    this.cards = [];
    this.currentIndex = 0;
    this.deckTitle = 'Luyện nghe Rảnh tay';
    this.isPlaying = false;
    this.isPaused = false;
    this.isLooping = false;
    // 'idle' | 'headword' | 'pause_headword' | 'recall_pause' | 'meaning' | 'example' | 'pause_example' | 'finished'
    this.phase = 'idle';

    // Base delay in seconds (1, 2, or 3)
    this.delaySpeed = 2; // Default 2s base
    this.headwordDelayMs = 1500; // Nghỉ 1.5s sau Headword
    this.exampleDelayMs = 2000; // Nghỉ 2.0s sau Example

    // Active-Recall Audio Mode: EN headword -> pause N seconds -> VI meaning & example -> next
    this.activeRecallMode = false;
    this.recallPauseMs = 3000;
    // Speak Vietnamese meaning via server Kokoro-Vietnamese (with Web Speech fallback), Hands-Free only
    this.speakMeaningEnabled = readSpeakMeaningPref();
    this._viAudio = null;
    this._viBlobCache = new Map();
    this._viInFlight = new Map();
    this._destroyed = false;

    // Screen Wake Lock
    this.wakeLockEnabled = false;
    this.isWakeLockActive = false;
    this._wakeLockSentinel = null;

    // Monotonic generation counter prevents concurrent runCardSequence() races
    this._runGen = 0;
    this.timerId = null;
    this._waitResolve = null;
    this._speechResolve = null;
    this._speechTimeoutId = null;
    this.abortController = null;
    this.listeners = new Set();
    this._mediaSessionBound = false;

    if (typeof document !== 'undefined') {
      this.initVisibilityHandler();
    }
  }

  initVisibilityHandler() {
    if (typeof document === 'undefined') return;

    if (this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    // Commute Audio: KHÔNG ép pause khi visibilityState === 'hidden' để nghe xuyên màn hình khóa.
    // Chỉ tự động xin lại Screen Wake Lock khi quay lại foreground.
    this.handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (this.isPlaying && this.wakeLockEnabled) {
          this._acquireWakeLock().catch(() => {});
        }
      }
    };

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  destroy() {
    this._destroyed = true;
    this.stop();
    this._stopVietnameseSpeech();
    if (this._viAudio) {
      try { this._viAudio.removeAttribute?.('src'); this._viAudio.src = ''; } catch (_) {}
    }
    if (typeof document !== 'undefined' && this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.handleVisibilityChange = null;
    }
    for (const url of this._viBlobCache.values()) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    this._viBlobCache.clear();
    this._viInFlight.clear();
    this.listeners.clear();
  }

  isWakeLockSupported() {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.wakeLock && typeof navigator.wakeLock.request === 'function')
    );
  }

  async _acquireWakeLock() {
    if (!this.wakeLockEnabled || !this.isPlaying || !this.isWakeLockSupported()) {
      return false;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return false;
    }
    if (this._wakeLockSentinel && !this._wakeLockSentinel.released) {
      this.isWakeLockActive = true;
      return true;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.isPlaying || !this.wakeLockEnabled) {
        try {
          await sentinel?.release?.();
        } catch (_) {}
        return false;
      }
      this._wakeLockSentinel = sentinel;
      this.isWakeLockActive = true;
      if (sentinel && typeof sentinel.addEventListener === 'function') {
        sentinel.addEventListener('release', () => {
          if (this._wakeLockSentinel === sentinel) {
            this._wakeLockSentinel = null;
            this.isWakeLockActive = false;
            this.notify();
          }
        });
      }
      this.notify();
      return true;
    } catch (_) {
      this.isWakeLockActive = false;
      return false;
    }
  }

  async _releaseWakeLock() {
    const sentinel = this._wakeLockSentinel;
    this._wakeLockSentinel = null;
    const wasActive = this.isWakeLockActive;
    this.isWakeLockActive = false;
    if (sentinel && typeof sentinel.release === 'function') {
      try {
        await sentinel.release();
      } catch (_) {}
    }
    if (wasActive) {
      this.notify();
    }
  }

  _bindMediaSessionHandlers() {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    if (this._mediaSessionBound) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setActionHandler !== 'function') return;

    const handlers = {
      play: () => { this.resume(); },
      pause: () => { this.pause(); },
      nexttrack: () => { this.next(); },
      previoustrack: () => { this.prev(); },
      stop: () => { this.stop(); },
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        ms.setActionHandler(action, handler);
      } catch (_) {}
    }
    this._mediaSessionBound = true;
  }

  _updateMediaSessionMetadata(card) {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    const ms = navigator.mediaSession;
    const headword = getCardHeadword(card) || this.deckTitle || 'QuizFast';
    const meaning = getCardVietnameseMeaning(card);
    const metaInit = {
      title: headword,
      artist: meaning || 'QuizFast Audio',
      album: this.deckTitle || 'Luyện nghe Rảnh tay',
      artwork: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    };
    try {
      ms.metadata = typeof MediaMetadata === 'function' ? new MediaMetadata(metaInit) : metaInit;
    } catch (_) {}
  }

  _setMediaSessionPlaybackState(playbackState) {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    try {
      navigator.mediaSession.playbackState = playbackState;
    } catch (_) {}
  }

  _clearMediaSession() {
    this._setMediaSessionPlaybackState('none');
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setActionHandler === 'function') {
      for (const action of MEDIA_SESSION_ACTIONS) {
        try {
          ms.setActionHandler(action, null);
        } catch (_) {}
      }
    }
    this._mediaSessionBound = false;
  }

  _stopVietnameseSpeech() {
    if (this._speechTimeoutId) {
      clearTimeout(this._speechTimeoutId);
      this._speechTimeoutId = null;
    }
    if (this._viAudio) {
      try {
        this._viAudio.onended = null;
        this._viAudio.onerror = null;
        this._viAudio.pause();
        this._viAudio.currentTime = 0;
      } catch (_) {}
    }
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
    if (this._speechResolve) {
      const resolve = this._speechResolve;
      this._speechResolve = null;
      resolve();
    }
  }

  _fetchVietnameseAudioUrl(text) {
    const clean = typeof text === 'string' ? text.trim().slice(0, 280) : '';
    if (!clean || typeof fetch !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.resolve(null);
    }
    if (this._viBlobCache.has(clean)) {
      const url = this._viBlobCache.get(clean);
      // Refresh LRU order
      this._viBlobCache.delete(clean);
      this._viBlobCache.set(clean, url);
      return Promise.resolve(url);
    }
    if (this._viInFlight.has(clean)) {
      return this._viInFlight.get(clean);
    }

    const headers = { 'Content-Type': 'application/json' };
    try {
      const token = getAuthToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch (_) {}

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const fetchTimeoutId = controller
      ? setTimeout(() => {
          try { controller.abort(); } catch (_) {}
        }, 6000)
      : null;
    fetchTimeoutId?.unref?.();

    const promise = fetch('/api/tts', {
      method: 'POST',
      headers,
      signal: controller?.signal,
      body: JSON.stringify({
        text: clean,
        voice: 'vi-female',
        emotion: 'natural',
        purpose: 'hands_free_meaning',
      }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const ct = String(res.headers?.get?.('content-type') || '');
        if (ct && !ct.includes('audio')) return null;
        const blob = await res.blob();
        if (this._destroyed || !blob || blob.size < 256) return null;
        const blobUrl = URL.createObjectURL(blob);
        if (this._viBlobCache.size >= VI_BLOB_CACHE_MAX) {
          const activeSrc = this._viAudio?.src || '';
          for (const [k, u] of this._viBlobCache.entries()) {
            if (u !== activeSrc) {
              this._viBlobCache.delete(k);
              try { URL.revokeObjectURL(u); } catch (_) {}
              break;
            }
          }
        }
        this._viBlobCache.set(clean, blobUrl);
        return blobUrl;
      })
      .catch(() => null)
      .finally(() => {
        if (fetchTimeoutId) clearTimeout(fetchTimeoutId);
        this._viInFlight.delete(clean);
      });

    this._viInFlight.set(clean, promise);
    return promise;
  }

  _prefetchVietnameseMeaning(card) {
    if (!this.speakMeaningEnabled) return;
    const meaning = getCardVietnameseMeaning(card);
    if (meaning) {
      this._fetchVietnameseAudioUrl(meaning).catch(() => {});
    }
  }

  _playVietnameseAudioUrl(url, gen) {
    if (!url || !this.isPlaying || gen !== this._runGen || typeof Audio === 'undefined') {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        if (this._speechTimeoutId) {
          clearTimeout(this._speechTimeoutId);
          this._speechTimeoutId = null;
        }
        if (this._speechResolve === done) {
          this._speechResolve = null;
        }
        resolve(ok);
      };

      this._stopVietnameseSpeech();
      this._speechResolve = () => done(true);

      try {
        if (!this._viAudio) {
          this._viAudio = new Audio();
        }
        const audio = this._viAudio;
        audio.src = url;
        audio.onended = () => done(true);
        audio.onerror = () => done(false);
        this._speechTimeoutId = setTimeout(() => {
          try {
            audio.onended = null;
            audio.onerror = null;
            audio.pause();
            audio.currentTime = 0;
          } catch (_) {}
          done(true);
        }, 18000);
        this._speechTimeoutId?.unref?.();

        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => done(false));
        }
      } catch (_) {
        done(false);
      }
    });
  }

  async _speakVietnameseMeaning(text, gen) {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean || !this.isPlaying || gen !== this._runGen) {
      return;
    }
    if (typeof this.speakMeaningHandler === 'function') {
      await Promise.resolve(this.speakMeaningHandler(clean, gen)).catch(() => {});
      return;
    }

    // 1. Primary: Server-side Kokoro-Vietnamese ONNX MP3 (works on lock screen, cached on disk)
    const audioUrl = await this._fetchVietnameseAudioUrl(clean);
    if (!this.isPlaying || gen !== this._runGen) return;
    if (audioUrl) {
      const played = await this._playVietnameseAudioUrl(audioUrl, gen);
      if (played) return;
    }

    // 2. Fallback: Browser Web Speech API vi-VN (when server Kokoro-VI is offline/unavailable)
    if (
      typeof window === 'undefined' ||
      !window.speechSynthesis ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      return;
    }

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this._speechTimeoutId) {
          clearTimeout(this._speechTimeoutId);
          this._speechTimeoutId = null;
        }
        if (this._speechResolve === done) {
          this._speechResolve = null;
        }
        resolve();
      };

      this._stopVietnameseSpeech();
      this._speechResolve = done;

      try {
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = 'vi-VN';
        utterance.rate = 1.0;
        const voices = typeof window.speechSynthesis.getVoices === 'function'
          ? window.speechSynthesis.getVoices()
          : [];
        const viVoice = Array.isArray(voices)
          ? voices.find((v) => v && typeof v.lang === 'string' && v.lang.toLowerCase().startsWith('vi'))
          : null;
        if (viVoice) utterance.voice = viVoice;
        utterance.onend = done;
        utterance.onerror = done;

        const maxMs = Math.min(15000, Math.max(4000, clean.length * 140));
        this._speechTimeoutId = setTimeout(done, maxMs);
        this._speechTimeoutId?.unref?.();

        window.speechSynthesis.speak(utterance);
      } catch (_) {
        done();
      }
    });
  }

  /**
   * Đăng ký lắng nghe thay đổi trạng thái
   */
  subscribe(listener) {
    this.listeners.add(listener);
    // Gửi ngay trạng thái hiện tại
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch (e) {
        console.warn('AudioPlayer listener error:', e);
      }
    }
  }

  getState() {
    const currentCard = this.cards[this.currentIndex] || null;
    return {
      cards: this.cards,
      totalCards: this.cards.length,
      currentIndex: this.currentIndex,
      currentCard,
      deckTitle: this.deckTitle,
      headword: getCardHeadword(currentCard),
      meaning: getCardVietnameseMeaning(currentCard),
      example: getCardExampleSentence(currentCard),
      isPlaying: this.isPlaying,
      isPaused: this.isPaused,
      isLooping: this.isLooping,
      phase: this.phase,
      delaySpeed: this.delaySpeed,
      headwordDelayMs: this.headwordDelayMs,
      exampleDelayMs: this.exampleDelayMs,
      activeRecallMode: this.activeRecallMode,
      recallPauseMs: this.recallPauseMs,
      speakMeaningEnabled: this.speakMeaningEnabled,
      wakeLockEnabled: this.wakeLockEnabled,
      isWakeLockActive: this.isWakeLockActive,
      wakeLockSupported: this.isWakeLockSupported(),
    };
  }

  setDeckTitle(title) {
    if (typeof title === 'string' && title.trim()) {
      this.deckTitle = title.trim();
      if (this.isPlaying && this.cards[this.currentIndex]) {
        this._updateMediaSessionMetadata(this.cards[this.currentIndex]);
      }
      this.notify();
    }
  }

  setCards(cards = [], startIndex = 0, options = {}) {
    this.stop();
    this.cards = Array.isArray(cards) ? cards : [];
    this.currentIndex = this.cards.length > 0
      ? Math.max(0, Math.min(startIndex, this.cards.length - 1))
      : 0;
    if (options && typeof options.title === 'string' && options.title.trim()) {
      this.deckTitle = options.title.trim();
    }
    this.notify();
  }

  setDelay(seconds = 2) {
    const s = Math.max(1, Math.min(Number(seconds) || 2, 5));
    this.delaySpeed = s;
    // Scale tương ứng tỷ lệ 1.5s và 2.0s
    this.headwordDelayMs = Math.round(s * 750); // e.g. 1s -> 750ms, 2s -> 1500ms, 3s -> 2250ms
    this.exampleDelayMs = Math.round(s * 1000); // e.g. 1s -> 1000ms, 2s -> 2000ms, 3s -> 3000ms
    this.notify();
  }

  setSpeakMeaningEnabled(enabled = true) {
    this.speakMeaningEnabled = Boolean(enabled);
    if (!this.speakMeaningEnabled) {
      this._stopVietnameseSpeech();
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SPEAK_VI_STORAGE_KEY, String(this.speakMeaningEnabled));
      }
    } catch (_) {}
    this.notify();
  }

  toggleSpeakMeaning() {
    this.setSpeakMeaningEnabled(!this.speakMeaningEnabled);
  }

  setActiveRecallMode(enabled = true) {
    this.activeRecallMode = Boolean(enabled);
    this.notify();
  }

  toggleActiveRecallMode() {
    this.activeRecallMode = !this.activeRecallMode;
    this.notify();
  }

  setRecallPauseMs(ms = 3000) {
    const numeric = Number(ms);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    this.recallPauseMs = Math.max(500, Math.min(Math.round(numeric), 15000));
    this.notify();
  }

  setWakeLockEnabled(enabled = true) {
    this.wakeLockEnabled = Boolean(enabled);
    if (this.wakeLockEnabled && this.isPlaying) {
      this._acquireWakeLock().catch(() => {});
    } else if (!this.wakeLockEnabled) {
      this._releaseWakeLock().catch(() => {});
    }
    this.notify();
  }

  toggleWakeLock() {
    this.setWakeLockEnabled(!this.wakeLockEnabled);
  }

  toggleLoop() {
    this.isLooping = !this.isLooping;
    this.notify();
  }

  setLoop(loop = true) {
    this.isLooping = Boolean(loop);
    this.notify();
  }

  clearWaitTimer() {
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this._waitResolve) {
      const resolve = this._waitResolve;
      this._waitResolve = null;
      resolve(false);
    }
  }

  stop() {
    this._runGen++;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();
    if (audioEngine && typeof audioEngine.setBackgroundPlayback === 'function') {
      audioEngine.setBackgroundPlayback(false);
    }
    this.isPlaying = false;
    this.isPaused = false;
    this.phase = 'idle';
    this._clearMediaSession();
    this._releaseWakeLock().catch(() => {});
    this.notify();
  }

  pause() {
    if (!this.isPlaying) return;
    this._runGen++;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();
    if (audioEngine && typeof audioEngine.setBackgroundPlayback === 'function') {
      audioEngine.setBackgroundPlayback(false);
    }
    this.isPlaying = false;
    this.isPaused = true;
    this._setMediaSessionPlaybackState('paused');
    this._releaseWakeLock().catch(() => {});
    this.notify();
  }

  async resume() {
    if (this.cards.length === 0) return;
    const gen = ++this._runGen;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();

    this.isPlaying = true;
    this.isPaused = false;
    if (audioEngine && typeof audioEngine.setBackgroundPlayback === 'function') {
      audioEngine.setBackgroundPlayback(true);
    }
    this._bindMediaSessionHandlers();
    this._setMediaSessionPlaybackState('playing');
    if (this.wakeLockEnabled) {
      this._acquireWakeLock().catch(() => {});
    }
    this.notify();
    await this.runCardSequence(this.currentIndex, gen);
  }

  async play(cards = null, startIndex = null) {
    if (cards) {
      this.cards = Array.isArray(cards) ? cards : [];
    }
    if (this.cards.length === 0) return;

    if (typeof startIndex === 'number') {
      this.currentIndex = Math.max(0, Math.min(startIndex, this.cards.length - 1));
    }

    const gen = ++this._runGen;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();

    this.isPlaying = true;
    this.isPaused = false;
    if (audioEngine && typeof audioEngine.setBackgroundPlayback === 'function') {
      audioEngine.setBackgroundPlayback(true);
    }
    this._bindMediaSessionHandlers();
    this._setMediaSessionPlaybackState('playing');
    if (this.wakeLockEnabled) {
      this._acquireWakeLock().catch(() => {});
    }
    this.notify();

    await this.runCardSequence(this.currentIndex, gen);
  }

  async next() {
    if (this.cards.length === 0) return;
    const gen = ++this._runGen;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();

    let nextIdx = this.currentIndex + 1;
    if (nextIdx >= this.cards.length) {
      nextIdx = this.isLooping ? 0 : this.cards.length - 1;
      if (!this.isLooping) {
        this.finish();
        return;
      }
    }

    this.currentIndex = nextIdx;
    if (this.isPlaying) {
      await this.runCardSequence(this.currentIndex, gen);
    } else {
      if (this.cards[this.currentIndex]) {
        this._updateMediaSessionMetadata(this.cards[this.currentIndex]);
      }
      this.notify();
    }
  }

  async prev() {
    if (this.cards.length === 0) return;
    const gen = ++this._runGen;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();

    let prevIdx = this.currentIndex - 1;
    if (prevIdx < 0) {
      prevIdx = this.isLooping ? this.cards.length - 1 : 0;
    }

    this.currentIndex = prevIdx;
    if (this.isPlaying) {
      await this.runCardSequence(this.currentIndex, gen);
    } else {
      if (this.cards[this.currentIndex]) {
        this._updateMediaSessionMetadata(this.cards[this.currentIndex]);
      }
      this.notify();
    }
  }

  finish() {
    this._runGen++;
    this.clearWaitTimer();
    this._stopVietnameseSpeech();
    stopAudio();
    if (audioEngine && typeof audioEngine.setBackgroundPlayback === 'function') {
      audioEngine.setBackgroundPlayback(false);
    }
    this.isPlaying = false;
    this.isPaused = false;
    this.phase = 'finished';
    this._clearMediaSession();
    this._releaseWakeLock().catch(() => {});
    this.notify();
  }

  wait(ms) {
    return new Promise((resolve) => {
      this.clearWaitTimer();
      this._waitResolve = resolve;
      this.timerId = setTimeout(() => {
        this.timerId = null;
        this._waitResolve = null;
        resolve(true);
      }, ms);
    });
  }

  async runCardSequence(index, gen = this._runGen) {
    if (!this.isPlaying || gen !== this._runGen) return;
    if (index >= this.cards.length) {
      if (this.isLooping && this.cards.length > 0) {
        this.currentIndex = 0;
        await this.runCardSequence(0, gen);
      } else {
        this.finish();
      }
      return;
    }

    this.currentIndex = index;
    const card = this.cards[index];
    const headword = getCardHeadword(card);
    const meaning = getCardVietnameseMeaning(card);
    const example = getCardExampleSentence(card);

    this._updateMediaSessionMetadata(card);

    // Lookahead Prefetch: trượt cửa sổ thẻ kế tiếp qua audioEngine.onCardChange để tránh dồn queue khi skip nhanh
    if (audioEngine && typeof audioEngine.onCardChange === 'function') {
      audioEngine.onCardChange(index, this.cards.slice(index + 1));
    }
    // Prefetch Vietnamese meaning MP3 for current & next card while English headword plays (0ms wait)
    if (this.speakMeaningEnabled) {
      this._prefetchVietnameseMeaning(card);
      if (this.cards[index + 1]) {
        this._prefetchVietnameseMeaning(this.cards[index + 1]);
      }
    }

    // 1. PHÁT HEADWORD TIẾNG ANH
    if (headword) {
      this.phase = 'headword';
      this.notify();
      try {
        await playAudio(headword, { preferHtml5Audio: true });
      } catch (err) {
        console.warn('Headword playback error:', err);
      }
      if (!this.isPlaying || gen !== this._runGen) return;
    }

    if (this.activeRecallMode) {
      // 2A. ACTIVE-RECALL PAUSE: Dừng N giây để người học tự gợi nhớ nghĩa
      this.phase = 'recall_pause';
      this.notify();
      const completedRecall = await this.wait(this.recallPauseMs);
      if (!completedRecall || !this.isPlaying || gen !== this._runGen) return;

      // 2B. ĐỌC NGHĨA TIẾNG VIỆT (Kokoro-Vietnamese ONNX MP3, fallback Web Speech) — tôn trọng công tắc speakMeaningEnabled
      if (this.speakMeaningEnabled && meaning) {
        this.phase = 'meaning';
        this.notify();
        await this._speakVietnameseMeaning(meaning, gen);
        if (!this.isPlaying || gen !== this._runGen) return;
      }
    } else {
      // 2. NGHỈ NGẮN SAU HEADWORD
      this.phase = 'pause_headword';
      this.notify();
      const completedPause = await this.wait(this.speakMeaningEnabled && meaning ? Math.min(700, this.headwordDelayMs) : this.headwordDelayMs);
      if (!completedPause || !this.isPlaying || gen !== this._runGen) return;

      // 2B. ĐỌC NGHĨA TIẾNG VIỆT (khi bật Đọc nghĩa tiếng Việt ở chế độ Nghe rảnh tay)
      if (this.speakMeaningEnabled && meaning) {
        this.phase = 'meaning';
        this.notify();
        await this._speakVietnameseMeaning(meaning, gen);
        if (!this.isPlaying || gen !== this._runGen) return;

        const completedMeaningPause = await this.wait(Math.min(700, this.headwordDelayMs));
        if (!completedMeaningPause || !this.isPlaying || gen !== this._runGen) return;
      }
    }

    // 3. PHÁT CÂU VÍ DỤ (NẾU CÓ)
    if (example) {
      this.phase = 'example';
      this.notify();
      try {
        await playAudio(example, { preferHtml5Audio: true });
      } catch (err) {
        console.warn('Example playback error:', err);
      }
      if (!this.isPlaying || gen !== this._runGen) return;

      // 4. NGHỈ SAU EXAMPLE (2.0s hoặc theo delaySpeed)
      this.phase = 'pause_example';
      this.notify();
      const completedExPause = await this.wait(this.exampleDelayMs);
      if (!completedExPause || !this.isPlaying || gen !== this._runGen) return;
    } else {
      // Nếu không có câu ví dụ, chờ thêm một chút rồi chuyển
      const completedShortPause = await this.wait(this.exampleDelayMs / 2);
      if (!completedShortPause || !this.isPlaying || gen !== this._runGen) return;
    }

    // 5. TỰ ĐỘNG CHUYỂN SANG TỪ TIẾP THEO
    if (!this.isPlaying || gen !== this._runGen) return;
    const nextIndex = this.currentIndex + 1;
    if (nextIndex < this.cards.length) {
      this.currentIndex = nextIndex;
      await this.runCardSequence(nextIndex, gen);
    } else if (this.isLooping && this.cards.length > 0) {
      this.currentIndex = 0;
      await this.runCardSequence(0, gen);
    } else {
      this.finish();
    }
  }
}

// Singleton export
export const audioPlayerEngine = new AudioPlayerEngine();
export default audioPlayerEngine;
