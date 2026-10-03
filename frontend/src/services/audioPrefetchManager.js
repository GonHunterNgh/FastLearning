import { prefetchAudioBatch } from './api.js';
import { getAppSettings } from './storage.js';
import { buildPrefetchWordsForCards } from './prefetchWords.js';

/**
 * AudioPrefetchManager
 * 
 * Quản lý tải trước thông minh cho âm thanh Azure Speech TTS:
 * 1. Chế độ bình thường (Normal Sliding Window):
 *    - Tải trước 10 từ tính từ vị trí thẻ hiện tại (từ currentIndex đến currentIndex + 9).
 *    - Khi người dùng tiến lên từng từ (từ 1 sang từ 2), cửa sổ trượt tịnh tiến mở rộng thêm 1 từ
 *      (từ 11) để luôn sẵn sàng 10 từ phía trước.
 * 
 * 2. Chế độ thử giọng đọc (3-Word Voice Trial Mode):
 *    - Khi người dùng đổi giọng đọc, chỉ tải trước đúng 3 từ tính từ vị trí hiện tại.
 *    - Điểm neo trialBaseIndex ghi nhận vị trí lúc đổi giọng.
 *    - Nếu người dùng chuyển liên tiếp 2 từ (đạt currentIndex - trialBaseIndex >= 2, tức đến từ thứ 3):
 *      -> Xác nhận ưng ý giọng đọc mới, thoát trial mode và quay lại cơ chế cửa sổ trượt 10 từ bình thường!
 */
export class AudioPrefetchManager {
  constructor() {
    this.cards = [];
    this.activeVoice = getAppSettings().speechVoice || 'en-GB-SoniaNeural';
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    this.prefetchNowCalls = 0;
    this.lastPrefetchNowWords = 0;
  }

  /**
   * Thiết lập danh sách thẻ của học phần hiện tại và tải trước 10 từ đầu tiên
   */
  setCards(cards) {
    this.cards = Array.isArray(cards) ? cards : [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    this.activeVoice = getAppSettings().speechVoice || 'en-GB-SoniaNeural';
    this.prefetchCurrentWindow();
  }

  /**
   * Xử lý sự kiện vị trí thẻ thay đổi (cả trong Học và Kiểm tra)
   */
  onCardChange(newIndex) {
    if (typeof newIndex !== 'number' || newIndex < 0) return;
    if (newIndex === this.currentIndex && this.cards.length > 0) return;

    this.currentIndex = newIndex;

    if (this.isTrialMode) {
      if (newIndex < this.trialBaseIndex) {
        // Người dùng lùi lại phía trước điểm thử giọng -> cập nhật lại điểm neo
        this.trialBaseIndex = newIndex;
      } else if (newIndex - this.trialBaseIndex >= 2) {
        // Người dùng chuyển tiếp liên tiếp 2 từ (đến từ thứ 3 tính từ vị trí đổi giọng)
        // Thoát chế độ thử giọng và kích hoạt cơ chế cửa sổ trượt 10 từ bình thường!
        this.isTrialMode = false;
        this.prefetchCurrentWindow();
      }
      // Nếu newIndex - trialBaseIndex < 2: vẫn trong trial, 3 từ đã được tải sẵn lúc đổi giọng
      return;
    }

    // Chế độ bình thường: trượt cửa sổ 10 từ phía trước
    this.prefetchCurrentWindow();
  }

  /**
   * Kích hoạt khi người dùng thay đổi giọng đọc trong cài đặt
   */
  onVoiceChange(newVoice, currentCardIndex = this.currentIndex) {
    if (!newVoice) return;
    const targetIndex = typeof currentCardIndex === 'number' && currentCardIndex >= 0
      ? currentCardIndex
      : this.currentIndex;

    if (newVoice === this.activeVoice && !this.isTrialMode) {
      return;
    }

    this.activeVoice = newVoice;
    this.currentIndex = targetIndex;
    this.isTrialMode = true;
    this.trialBaseIndex = targetIndex;

    // Chế độ thử giọng: Chỉ tải trước 3 từ từ vị trí hiện tại
    this.prefetchWindow(targetIndex, 3, newVoice);
  }

  /**
   * Tải trước một cửa sổ N từ bắt đầu từ startIndex
   */
  prefetchWindow(startIndex, count, voice = this.activeVoice) {
    if (!this.cards || this.cards.length === 0) return;
    const slice = this.cards.slice(startIndex, startIndex + count);
    const rawWords = buildPrefetchWordsForCards(slice);
    if (rawWords.length > 0) {
      prefetchAudioBatch(rawWords, { voice });
    }
  }

  /**
   * Tải trước cửa sổ trượt 10 từ tính từ vị trí hiện tại
   */
  prefetchCurrentWindow() {
    this.prefetchWindow(this.currentIndex, 10, this.activeVoice);
  }

  /**
   * Tải trước NGAY các thẻ được chỉ định (dùng cho Quiz/Match nơi thứ tự
   * phát âm không theo index của this.cards).
   */
  prefetchCardsNow(cards) {
    if (!Array.isArray(cards) || cards.length === 0) return;
    const valid = cards.filter(Boolean);
    if (valid.length === 0) return;
    const words = buildPrefetchWordsForCards(valid);
    this.prefetchNowCalls += 1;
    this.lastPrefetchNowWords = words.length;
    if (words.length > 0) {
      prefetchAudioBatch(words, { voice: this.activeVoice });
    }
  }

  /**
   * Trả về trạng thái hiện tại (phục vụ kiểm tra & gỡ lỗi)
   */
  getState() {
    return {
      activeVoice: this.activeVoice,
      currentIndex: this.currentIndex,
      isTrialMode: this.isTrialMode,
      trialBaseIndex: this.trialBaseIndex,
      cardCount: this.cards.length,
      prefetchNowCalls: this.prefetchNowCalls,
      lastPrefetchNowWords: this.lastPrefetchNowWords,
    };
  }
}

export const audioPrefetchManager = new AudioPrefetchManager();
