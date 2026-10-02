# Dual-Brain Exchange (Antigravity ↔ OpenCode via Qwen-3.8-27B)

Chào bạn, với tư cách là **OpenCode Senior Red Team Architect & Lead Reviewer**, tôi đã tiến hành rà soát sâu (Deep Dive) và thực hiện **Pre-Mortem** (giả định dự án đã thất bại để tìm nguyên nhân) cho hệ thống Quizlet Azure TTS của bạn.

Dưới đây là báo cáo Audit toàn diện, tập trung vào các lỗ hổng logic, rủi ro kiến trúc và đề xuất giải pháp tối ưu cho tính năng "Gợi ý câu ví dụ có sẵn".

---

# PHẦN 1: AUDIT LỖI TIỀM NĂNG & LOGIC BUGS

## 1.1. Vấn đề Azure Speech API Key & Lỗ hổng Crash Ngầm

### Phân tích hiện trạng
*   **Cấu hình:** Bạn đang cân nhắc giữa việc dùng `.env` (Server-side) và User Key (Frontend Settings).
*   **Lỗ hổng logic:** Endpoint `/api/tts/prefetch` hiện tại **không nhận** Speech Key từ Frontend.
*   **Rủi ro Crash Ngầm (Silent Failure):**
    *   Nếu Server không có Key trong `.env` và User nhập Key vào Frontend Settings, nhưng Frontend không truyền Key này lên Server khi gọi `/api/tts/prefetch`, thì Server sẽ dùng Key mặc định (rỗng hoặc sai).
    *   Azure API sẽ trả về lỗi `401 Unauthorized` hoặc `403 Forbidden`.
    *   Nếu code không xử lý lỗi HTTP này một cách rõ ràng (chỉ log error hoặc return empty array), người dùng sẽ thấy "Không có âm thanh" hoặc "Đang tải..." mãi mãi mà không biết tại sao. Đây là **Silent Crash**.

### Đề xuất sửa chữa (Fix)
1.  **Nguyên tắc An toàn:** **Không bao giờ** gửi Azure Speech Key từ Frontend lên Server nếu Server đã có Key. Nếu Server không có Key, hãy yêu cầu User nhập Key và **Frontend gọi trực tiếp Azure API** (nếu CORS cho phép) hoặc **Server phải nhận Key từ Request Header/Body** một cách an toàn.
2.  **Giải pháp khuyến nghị (Hybrid Approach):**
    *   **Case 1 (Server có Key):** Frontend không gửi Key. Server dùng Key từ `.env`.
    *   **Case 2 (Server không có Key):** Frontend gửi Key trong Header `X-Azure-Speech-Key` (hoặc Body). Server kiểm tra: nếu Header có Key, dùng Key đó; nếu không, dùng Key từ `.env`.
    *   **Xử lý lỗi:** Bắt buộc phải có `try-catch` và trả về mã lỗi cụ thể (ví dụ: `401: Invalid Key`) để Frontend hiển thị thông báo rõ ràng: *"Vui lòng kiểm tra lại Azure Speech Key trong Settings"*.

## 1.2. Audio Cache: Đồng bộ MD5 & Lỗ hổng Path

### Phân tích hiện trạng
*   **Cache Key:** MD5 của chuỗi từ vựng đã chuẩn hóa.
*   **Lỗ hổng 1: Relative Path `AUDIO_CACHE_DIR`**
    *   Nếu `AUDIO_CACHE_DIR` là đường dẫn tương đối (ví dụ: `./cache/audio`), và CWD (Current Working Directory) của Node.js thay đổi (ví dụ: khi chạy qua PM2, Docker, hoặc script khởi động từ thư mục khác), hệ thống sẽ ghi/đọc file vào sai vị trí.
    *   **Hậu quả:** Cache không hoạt động, tạo ra hàng nghìn file rác ở thư mục gốc, hoặc lỗi `ENOENT` khi đọc.
*   **Lỗ hổng 2: Chuẩn hóa chuỗi (Normalization)**
    *   Frontend: `playAudio` và `prefetchAudioBatch` có thể chuẩn hóa khác nhau (ví dụ: một bên strip POS, một bên không; một bên lowercase, một bên giữ nguyên).
    *   Backend: `synthesize_speech` và `prefetch_words` cũng có thể chuẩn hóa khác nhau.
    *   **Hậu quả:** Cùng một từ, nhưng MD5 khác nhau -> Cache miss -> Gọi API Azure thừa -> Tốn tiền và chậm.
*   **Lỗ hổng 3: In-flight Promise Deduplication**
    *   Nếu 2 request cùng lúc cho cùng một từ (ví dụ: User click nhanh 2 lần, hoặc prefetch trùng), hệ thống sẽ gọi Azure API 2 lần.
    *   **Hậu quả:** Tốn bandwidth, có thể bị rate limit.

### Đề xuất sửa chữa (Fix)
1.  **Absolute Path:**
    ```javascript
    const path = require('path');
    const AUDIO_CACHE_DIR = path.resolve(__dirname, '../cache/audio'); // Đảm bảo absolute
    ```
2.  **Chuẩn hóa chuỗi thống nhất (Single Source of Truth):**
    *   Tạo một hàm utility `normalizeForCache(text)`:
        ```javascript
        function normalizeForCache(text) {
            return text
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, '') // Xóa dấu câu, POS tags
                .replace(/\s+/g, ' ')       // Gộp khoảng trắng
                .trim();
        }
        ```
    *   **Bắt buộc** cả Frontend (khi tính MD5) và Backend (khi tính MD5) phải dùng cùng logic này. Tốt nhất: **Frontend gửi raw text, Backend tính MD5 sau khi chuẩn hóa**. Frontend chỉ dùng MD5 để kiểm tra cache client-side (nếu có).
3.  **In-flight Deduplication (Backend):**
    ```javascript
    const inFlightPromises = new Map();

    async function synthesizeSpeech(text) {
        const cacheKey = md5(normalizeForCache(text));
        
        // Kiểm tra cache disk trước
        if (fs.existsSync(getCachePath(cacheKey))) {
            return getCachePath(cacheKey);
        }

        // Kiểm tra in-flight
        if (inFlightPromises.has(cacheKey)) {
            return inFlightPromises.get(cacheKey);
        }

        // Tạo promise mới
        const promise = (async () => {
            try {
                const audioBuffer = await callAzureAPI(text);
                const filePath = saveToCache(cacheKey, audioBuffer);
                return filePath;
            } finally {
                inFlightPromises.delete(cacheKey);
            }
        })();

        inFlightPromises.set(cacheKey, promise);
        return promise;
    }
    ```

---

# PHẦN 2: TÍNH NĂNG GỢI Ý CÂU VÍ DỤ CÓ SẴN (PRE-CACHED AUDIO)

## 2.1. Yêu cầu
*   Khi User tạo từ mới (ví dụ: `novel`), hệ thống cần phát hiện từ này có trong các câu ví dụ có sẵn (defaultSetsData hoặc localStorage).
*   Nếu có, gợi ý câu đó và dán nhãn `⚡ Đã có âm thanh sẵn` (nếu MD5 hit).
*   Triết lý: **Ponytail/YAGNI** (Không làm quá phức tạp, chỉ làm những gì cần thiết).

## 2.2. Phân tích Phương án

### Phương án A: Client-side Inverted Index (Khuyến nghị)
*   **Cách hoạt động:**
    1.  Khi app khởi động, Frontend tải tất cả các bộ từ (defaultSetsData + localStorage).
    2.  Xây dựng một **Inverted Index** trong memory: `{ "novel": ["This movie was adapted from a famous novel.", ...], "unknown": ["They set out to explore the unknown regions..."] }`.
    3.  Khi User nhập từ mới, tra cứu index này.
    4.  Nếu tìm thấy, kiểm tra xem câu đó có trong **Client-side Audio Cache** (Blob URL hoặc IndexedDB) không?
        *   Nếu có: Dán nhãn `⚡`.
        *   Nếu không: Gợi ý câu, nhưng không dán nhãn (hoặc kiểm tra Server cache qua API nhẹ).
*   **Pros:**
    *   **Tốc độ:** O(1) lookup, không cần gọi API.
    *   **YAGNI:** Không cần thêm endpoint mới, không cần thay đổi backend.
    *   **Offline-first:** Hoạt động tốt khi offline.
*   **Cons:**
    *   **Memory:** Nếu bộ từ rất lớn (10,000+ từ), index có thể chiếm nhiều memory. Nhưng với Quizlet, thường < 5,000 từ, nên chấp nhận được.
    *   **Cache Sync:** Client cache có thể không đồng bộ với Server cache. Cần cơ chế kiểm tra Server cache nếu muốn chính xác 100%.

### Phương án B: Backend API Endpoint `/api/examples/suggest`
*   **Cách hoạt động:**
    1.  Frontend gọi `GET /api/examples/suggest?word=novel`.
    2.  Backend tra cứu database/file các câu ví dụ.
    3.  Backend kiểm tra xem câu đó có trong `AUDIO_CACHE_DIR` không (MD5 hit).
    4.  Trả về danh sách câu + flag `hasCachedAudio: true/false`.
*   **Pros:**
    *   **Chính xác:** Server biết chính xác cache nào có sẵn.
    *   **Scalable:** Nếu bộ từ rất lớn, server xử lý tốt hơn.
*   **Cons:**
    *   **Latency:** Mỗi lần User gõ từ, phải chờ API response.
    *   **Complexity:** Phải viết endpoint mới, xử lý query, tối ưu DB.
    *   **YAGNI Violation:** Quá phức tạp cho tính năng "gợi ý".

## 2.3. Pre-Mortem Rủi ro (Giả định tính năng thất bại)

| Rủi ro | Nguyên nhân | Hậu quả | Giải pháp phòng ngừa |
| :--- | :--- | :--- | :--- |
| **Gợi ý sai** | Inverted index không được cập nhật khi User thêm/xóa từ trong localStorage. | User thấy gợi ý câu không liên quan hoặc không tồn tại. | Rebuild index mỗi khi localStorage thay đổi (debounce 500ms). |
| **Nhãn `⚡` sai** | Client cache có, nhưng Server cache không có (hoặc ngược lại). | User click vào câu có nhãn `⚡` nhưng vẫn phải tải audio từ Azure (chậm). | Chỉ dán nhãn `⚡` nếu **Client-side cache** có. Nếu không, không dán nhãn (an toàn hơn). |
| **Memory Leak** | Inverted index không được giải phóng khi User đổi bộ từ. | App chậm dần, crash trên mobile. | Dùng `WeakMap` hoặc xóa index cũ khi tạo index mới. |
| **Performance** | Tra cứu index trên 10,000 từ gây lag UI. | UI freeze khi User gõ. | Dùng `Web Worker` để xây dựng và tra cứu index. |

## 2.4. Đề xuất Giải pháp Tối ưu (Ponytail/YAGNI)

**Chọn Phương án A: Client-side Inverted Index** với các cải tiến sau:

### Bước 1: Xây dựng Inverted Index (Frontend)
```javascript
// utils/invertedIndex.js
class InvertedIndex {
    constructor() {
        this.index = new Map(); // word -> Set<exampleId>
        this.examples = new Map(); // exampleId -> { text, words }
    }

    buildFromSets(sets) {
        this.index.clear();
        this.examples.clear();

        sets.forEach(set => {
            set.words.forEach(word => {
                if (word.examples) {
                    word.examples.forEach(example => {
                        const exampleId = md5(example.text); // Dùng MD5 làm ID duy nhất
                        this.examples.set(exampleId, { text: example.text, words: word.words });

                        // Thêm từ vào index
                        const normalizedWords = word.words.map(w => normalizeForCache(w));
                        normalizedWords.forEach(nw => {
                            if (!this.index.has(nw)) {
                                this.index.set(nw, new Set());
                            }
                            this.index.get(nw).add(exampleId);
                        });
                    });
                }
            });
        });
    }

    getSuggestions(word) {
        const normalizedWord = normalizeForCache(word);
        const exampleIds = this.index.get(normalizedWord) || new Set();
        
        return Array.from(exampleIds).map(id => this.examples.get(id));
    }
}
```

### Bước 2: Kiểm tra Client-side Audio Cache
```javascript
// utils/audioCache.js
const clientAudioCache = new Map(); // text -> blobUrl

function checkClientCache(text) {
    const normalized = normalizeForCache(text);
    return clientAudioCache.has(normalized);
}

function suggestExamplesWithCache(word) {
    const suggestions = invertedIndex.getSuggestions(word);
    
    return suggestions.map(example => ({
        text: example.text,
        hasCachedAudio: checkClientCache(example.text), // Chỉ dựa vào client cache
        // Nếu muốn chính xác hơn, có thể gọi API nhẹ để kiểm tra server cache, nhưng YAGNI -> bỏ qua
    }));
}
```

### Bước 3: UI/UX
*   Khi User nhập từ, hiển thị dropdown gợi ý.
*   Nếu `hasCachedAudio === true`, hiển thị icon `⚡` và màu xanh lá.
*   Nếu `hasCachedAudio === false`, hiển thị icon `🔊` và màu xám.
*   Khi User click vào gợi ý, nếu có cache, phát ngay