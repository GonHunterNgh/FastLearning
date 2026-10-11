# Deep AudioEngine Architecture Consolidation

Hợp nhất toàn bộ 5 module xử lý âm thanh phân mảnh (`api.js`, `audioPrefetchManager.js`, `audioPlayerEngine.js`, `prefetchWords.js`, `lruCache.js`) thành một Deep Module duy nhất `AudioEngine` (`frontend/src/services/audioEngine.js`).

## Status

Accepted

## Context

Trước đây, logic âm thanh bị xé nhỏ trên 5 file khác nhau:
1. `api.js` ôm 400 dòng code quản lý Web Audio context, auto-unlock listeners, `audioBufferCache`, và `audioBlobCache`.
2. `audioPrefetchManager.js` quản lý cửa sổ trượt 10 từ và trial mode 3 từ.
3. `prefetchWords.js` phụ trách bóc tách từ vựng từ card.
4. Caller (như `LearnMode.jsx`) phải import 4 file riêng rẽ, tự kích hoạt prefetch và xử lý audio state.
5. Sự phân mảnh làm tăng nguy cơ rò rỉ Web Audio context và khó viết unit test độc lập.

## Decision

1. **Deep Module `AudioEngine`**: Tập trung 100% logic âm thanh vào `frontend/src/services/audioEngine.js` với interface tinh gọn:
   - `audioEngine.play(cardOrText, options)`
   - `audioEngine.prefetch(cards, currentIndex)`
   - `audioEngine.setVoice(voice)`
   - `audioEngine.stop()`
   - `audioEngine.prewarm()`
2. **Ẩn toàn bộ implementation phức tạp bên trong**:
   - WebAudio AudioContext lifecycle, resume & silent buffer prewarm cho iOS Safari.
   - Tier-1 LRU Blob Cache (60 phần tử) + in-memory AudioBuffer decode cache.
   - In-flight request deduplication.
   - Làm sạch POS tag (`cleanTextForTTS`) & SSML Parity.
   - Sliding window 10 từ & trial mode 3 từ.
3. **Backward Compatibility**: `api.js` và `audioPrefetchManager.js` đóng vai trò re-export adapters ủy quyền trực tiếp sang `audioEngine`, bảo đảm 100% callers hiện có không bị gãy.
4. **LearnMode Integration**: `LearnMode.jsx` chỉ cần import `audioEngine` cho toàn bộ tác vụ nạp deck, chuyển thẻ và phát âm thanh.

## Consequences

- Cắt giảm ~400 dòng boilerplate rò rỉ trong `api.js`.
- Tập trung toàn bộ bug âm thanh, prefetch và WebAudio vào 1 file duy nhất (`AudioEngine`).
- Bộ unit test `audioEngine.test.js` chạy độc lập trong 40ms với Node test runner native.
- Tốc độ và trải nghiệm phát âm thanh không thay đổi, độ tin cậy tăng cao.
