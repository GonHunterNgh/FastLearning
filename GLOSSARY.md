# FastLearning (Quizlet Azure TTS)

Ứng dụng học từ vựng tiếng Anh giao diện phong cách Quizlet, tích hợp giọng đọc chuẩn Native qua Azure Speech TTS, trích xuất dữ liệu Quizlet thông minh, và hỗ trợ thuật toán lặp lại ngắt quãng (SRS).

## Language

### Vocabulary & Card Structure

**Headword**:
Từ vựng chính hiển thị nổi bật trên thẻ flashcard (không bao gồm nhãn loại từ hay câu ví dụ).
_Avoid_: Keyword, root word, main word

**POS Tag**:
Ký hiệu loại từ (Part-of-Speech) đặt trong ngoặc đơn sau từ chính, ví dụ `(n)`, `(v)`, `(adj)`, `(adv)`.
_Avoid_: Word class, grammar tag, lexical category

**Clean Text**:
Chuỗi văn bản đã được bóc tách toàn bộ nhãn POS, dấu ngoặc và khoảng trắng thừa trước khi gửi lên Azure TTS để tránh việc giọng đọc phát âm cả dấu ngoặc.
_Avoid_: Sanitized text, raw text, stripped text

**Card**:
Thẻ học gồm mặt trước (Headword, POS Tag, ví dụ) và mặt sau (định nghĩa tiếng Việt, phiên âm IPA, giải nghĩa).
_Avoid_: Flashcard item, vocab row, entry

**Study Set**:
Bộ học phần gồm danh sách nhiều Card được tạo thủ công, nhập từ Quizlet URL hoặc sinh tự động bởi AI.
_Avoid_: Deck, folder, word list, playlist

### Audio & Cache System

**Audio Tier-1 Cache**:
Bộ nhớ đệm in-memory phía client sử dụng `Map<cacheKey, blobUrl>` (giới hạn LRU 60 phần tử) để phát lại âm thanh tức thì (0ms) trong cùng một phiên học.
_Avoid_: Client cache, memory audio, browser cache

**Audio Tier-2 Cache**:
Bộ nhớ đệm lưu trữ vĩnh viễn trên đĩa cứng server tại `cache/audio/<md5>.mp3`, phục vụ file trực tiếp không gọi lại Azure Speech API.
_Avoid_: Server cache, disk audio, file store

**SSML Parity**:
Nguyên tắc bảo đảm văn bản dùng để tính MD5 cache key phải trùng khớp 100% với văn bản nhúng trong SSML gửi lên Azure Speech API, chống lỗi poison cache vĩnh viễn.
_Avoid_: Hash equality, audio consistency

**BYOK Namespace**:
Cơ chế gắn hậu tố sha256 (12 ký tự) của Speech Key vào cache key khi người dùng tự cung cấp Azure API Key (Bring Your Own Key), nhằm tách biệt không gian cache cá nhân với server cache chung.
_Avoid_: Custom key cache, user cache partition

### Study Modes & Scheduling

**Free Learning Session**:
Chế độ học tự do toàn bộ các thẻ trong học phần đang mở mà không bị giới hạn bởi lịch ôn tập.
_Avoid_: Normal study, open study, unconstrained mode

**Daily Due Session**:
Chế độ ôn tập có lọc, chỉ tải các thẻ đã đến hạn ôn trong ngày dựa theo thuật toán Spaced Repetition (SRS).
_Avoid_: SRS review, due queue, spaced mode

**Mode Navigation**:
Thanh chuyển đổi chế độ học (Học tập, Ghép thẻ, Chính tả) dạng segmented pill đặt ngay phía trên khung hiển thị thẻ flashcard.
_Avoid_: Bottom bar, study selector, mode tabs
