import { playAudio, stopAudio } from './api.js';
import { parseCardTerm, cleanTextForTTS, cleanExampleForTTS } from './termParser.js';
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
  const parsed = parseCardTerm(card.term || '');
  if (parsed.exampleText) {
    return cleanExampleForTTS(parsed.exampleText);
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

export class AudioPlayerEngine {
  constructor() {
    this.cards = [];
    this.currentIndex = 0;
    this.isPlaying = false;
    this.isPaused = false;
    this.isLooping = false;
    this.phase = 'idle'; // 'idle' | 'headword' | 'pause_headword' | 'example' | 'pause_example' | 'finished'
    
    // Base delay in seconds (1, 2, or 3)
    this.delaySpeed = 2; // Default 2s base
    this.headwordDelayMs = 1500; // Nghỉ 1.5s sau Headword
    this.exampleDelayMs = 2000; // Nghỉ 2.0s sau Example

    this.timerId = null;
    this.abortController = null;
    this.listeners = new Set();
    this._wasPausedByBackground = false;

    if (typeof document !== 'undefined') {
      this.initVisibilityHandler();
    }
  }

  initVisibilityHandler() {
    if (typeof document === 'undefined') return;

    if (this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (this.isPlaying && !this.isPaused) {
          this._wasPausedByBackground = true;
          this.pause();
        }
      } else if (document.visibilityState === 'visible') {
        if (this._wasPausedByBackground) {
          // Không tự động play ngay vì thiếu User Gesture trên iOS, nhưng giữ trạng thái sẵn sàng để người dùng chạm vào nút Play/Resume trên modal hoặc màn hình thì tiếp tục chạy đúng vị trí thẻ đó.
          this._wasPausedByBackground = false;
        }
      }
    };

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  destroy() {
    this.stop();
    if (typeof document !== 'undefined' && this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.handleVisibilityChange = null;
    }
    this.listeners.clear();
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
      headword: getCardHeadword(currentCard),
      example: getCardExampleSentence(currentCard),
      isPlaying: this.isPlaying,
      isPaused: this.isPaused,
      isLooping: this.isLooping,
      phase: this.phase,
      delaySpeed: this.delaySpeed,
      headwordDelayMs: this.headwordDelayMs,
      exampleDelayMs: this.exampleDelayMs,
    };
  }

  setCards(cards = [], startIndex = 0) {
    this.stop();
    this.cards = Array.isArray(cards) ? cards : [];
    this.currentIndex = Math.max(0, Math.min(startIndex, this.cards.length - 1));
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
  }

  stop() {
    this.clearWaitTimer();
    stopAudio();
    this.isPlaying = false;
    this.isPaused = false;
    this.phase = 'idle';
    this.notify();
  }

  pause() {
    if (!this.isPlaying) return;
    this.clearWaitTimer();
    stopAudio();
    this.isPlaying = false;
    this.isPaused = true;
    this.notify();
  }

  async resume() {
    if (this.cards.length === 0) return;
    this.isPlaying = true;
    this.isPaused = false;
    this.notify();
    await this.runCardSequence(this.currentIndex);
  }

  async play(cards = null, startIndex = null) {
    if (cards) {
      this.cards = Array.isArray(cards) ? cards : [];
    }
    if (this.cards.length === 0) return;

    if (typeof startIndex === 'number') {
      this.currentIndex = Math.max(0, Math.min(startIndex, this.cards.length - 1));
    }

    this.clearWaitTimer();
    stopAudio();

    this.isPlaying = true;
    this.isPaused = false;
    this.notify();

    await this.runCardSequence(this.currentIndex);
  }

  async next() {
    if (this.cards.length === 0) return;
    this.clearWaitTimer();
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
      await this.runCardSequence(this.currentIndex);
    } else {
      this.notify();
    }
  }

  async prev() {
    if (this.cards.length === 0) return;
    this.clearWaitTimer();
    stopAudio();

    let prevIdx = this.currentIndex - 1;
    if (prevIdx < 0) {
      prevIdx = this.isLooping ? this.cards.length - 1 : 0;
    }

    this.currentIndex = prevIdx;
    if (this.isPlaying) {
      await this.runCardSequence(this.currentIndex);
    } else {
      this.notify();
    }
  }

  finish() {
    this.clearWaitTimer();
    stopAudio();
    this.isPlaying = false;
    this.isPaused = false;
    this.phase = 'finished';
    this.notify();
  }

  wait(ms) {
    return new Promise((resolve) => {
      this.clearWaitTimer();
      this.timerId = setTimeout(() => {
        this.timerId = null;
        resolve();
      }, ms);
    });
  }

  async runCardSequence(index) {
    if (!this.isPlaying) return;
    if (index >= this.cards.length) {
      if (this.isLooping && this.cards.length > 0) {
        this.currentIndex = 0;
        await this.runCardSequence(0);
      } else {
        this.finish();
      }
      return;
    }

    this.currentIndex = index;
    const card = this.cards[index];
    const headword = getCardHeadword(card);
    const example = getCardExampleSentence(card);

    // Lookahead Prefetch: Nạp trước thẻ kế tiếp (index + 1) trong khi thẻ hiện tại đang phát và nghỉ
    const nextCard = this.cards[index + 1];
    if (nextCard && audioEngine && typeof audioEngine.prefetchCardsNow === 'function') {
      audioEngine.prefetchCardsNow([nextCard]).catch(() => {});
    }

    // 1. PHÁT HEADWORD
    if (headword) {
      this.phase = 'headword';
      this.notify();
      try {
        await playAudio(headword);
      } catch (err) {
        console.warn('Headword playback error:', err);
      }
      if (!this.isPlaying) return;
    }

    // 2. NGHỈ SAU HEADWORD (1.5s hoặc theo delaySpeed)
    this.phase = 'pause_headword';
    this.notify();
    await this.wait(this.headwordDelayMs);
    if (!this.isPlaying) return;

    // 3. PHÁT CÂU VÍ DỤ (NẾU CÓ)
    if (example) {
      this.phase = 'example';
      this.notify();
      try {
        await playAudio(example);
      } catch (err) {
        console.warn('Example playback error:', err);
      }
      if (!this.isPlaying) return;

      // 4. NGHỈ SAU EXAMPLE (2.0s hoặc theo delaySpeed)
      this.phase = 'pause_example';
      this.notify();
      await this.wait(this.exampleDelayMs);
      if (!this.isPlaying) return;
    } else {
      // Nếu không có câu ví dụ, chờ thêm một chút rồi chuyển
      await this.wait(this.exampleDelayMs / 2);
      if (!this.isPlaying) return;
    }

    // 5. TỰ ĐỘNG CHUYỂN SANG TỪ TIẾP THEO
    const nextIndex = this.currentIndex + 1;
    if (nextIndex < this.cards.length) {
      this.currentIndex = nextIndex;
      await this.runCardSequence(nextIndex);
    } else if (this.isLooping && this.cards.length > 0) {
      this.currentIndex = 0;
      await this.runCardSequence(0);
    } else {
      this.finish();
    }
  }
}

// Singleton export
export const audioPlayerEngine = new AudioPlayerEngine();
export default audioPlayerEngine;
