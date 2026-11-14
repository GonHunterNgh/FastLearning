import { audioPrefetchManager } from './audioPrefetchManager.js';

/**
 * AudioPrefetchCoordinator - Điều phối tiến trình nạp trước âm thanh nền.
 * 
 * Ràng buộc kỹ thuật (R2-5):
 * 1. Giữ nguyên luật nhường 1 luồng duy nhất của Kokoro WASM Worker chống giật lag UI / 100% CPU.
 * 2. Giới hạn số lượng thẻ nạp trước tối đa MAX_PHASE3_CARDS = 30.
 * 3. Bảo vệ các timeout fallback sang Azure TTS.
 */
export class AudioPrefetchCoordinator {
  constructor(manager = audioPrefetchManager) {
    this.manager = manager;
  }

  /**
   * Theo dõi vị trí thẻ hiện tại và trượt cửa sổ nạp trước.
   */
  onCardChange(index) {
    if (this.manager && typeof this.manager.onCardChange === 'function') {
      return this.manager.onCardChange(index);
    }
  }

  /**
   * Khi người dùng thay đổi giọng đọc trong cài đặt.
   */
  onVoiceChange(voice, currentCardIndex, newSettings) {
    if (this.manager && typeof this.manager.onVoiceChange === 'function') {
      return this.manager.onVoiceChange(voice, currentCardIndex, newSettings);
    }
  }

  /**
   * Thiết lập danh sách thẻ cho bộ từ hiện tại (sliding window).
   */
  setCards(cards) {
    if (this.manager && typeof this.manager.setCards === 'function') {
      return this.manager.setCards(cards);
    }
  }

  /**
   * Nạp trước các từ đầu tiên của các bộ gần đây cho trải nghiệm tức thì.
   */
  prefetchRecentSets(sets, activeSetId, count = 2) {
    if (this.manager && typeof this.manager.prefetchRecentSets === 'function') {
      return this.manager.prefetchRecentSets(sets, activeSetId, count);
    }
  }

  /**
   * Đồng bộ toàn bộ danh sách bộ từ cho Cross-Deck Cascade Ripple lookahead.
   */
  setAllSets(sets, activeSetId) {
    if (this.manager && typeof this.manager.setAllSets === 'function') {
      return this.manager.setAllSets(sets, activeSetId);
    }
  }

  /**
   * Kiểm tra xem Worker có đang sẵn sàng không.
   */
  isWorkerAvailable() {
    return Boolean(this.manager);
  }

  /**
   * Huỷ toàn bộ hàng đợi nạp trước và dọn dẹp bộ nhớ đệm âm thanh.
   */
  clear() {
    if (this.manager && typeof this.manager.clearQueue === 'function') {
      this.manager.clearQueue();
    }
  }
}

export const audioPrefetchCoordinator = new AudioPrefetchCoordinator();
