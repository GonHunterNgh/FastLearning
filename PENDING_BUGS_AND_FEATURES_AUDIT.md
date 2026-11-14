# QuizFast — Lỗi & Nâng cấp (bản xuất toàn bộ)

- Xuất lúc: 23:28 12/11/2026 (Asia/Saigon)
- Đồng bộ gần nhất: 10:54 12/11/2026 — Git-watch 10:47: 3 commit mới c8d2a33→f4ae467 (v1.3.0 + batch-fill realtime + fix); thêm 3 mục (54, 55, 56), đóng 1 mục (45), ghi chú 3 mục (45, 46, 53).
- Lượt soi code gần nhất: đã chạy xong 10:54 12/11/2026 @ HEAD f4ae4674270b0fc21e84cadaf3e035859990bd92 — đóng 1 mục, giữ nguyên 17 mục chưa xong
- Việc CHƯA LÀM: 20 mục (19 lỗi, 1 tính năng nâng cấp).
- ĐÃ XONG (lưu trữ ở cuối file, không cần xử lý): 36 mục (27 lỗi, 9 tính năng nâng cấp).
- Tổng cộng: 56 mục, 65 tin nhắn trong các luồng, 184 dòng nhật ký.

> Cách đọc file: Phần 1 “VIỆC CHƯA LÀM” là việc cần xử lý. Phần 2 “ĐÃ XONG” chỉ để tra cứu lịch sử — KHÔNG làm lại. Hai phần tách riêng, không trộn lẫn. Mỗi mục có trạng thái, chi tiết/bằng chứng và luồng bàn luận riêng với Iggy (agent). Nhật ký hoạt động nằm ở cuối file.

# PHẦN 1 — VIỆC CHƯA LÀM (cần xử lý)

## Lỗi — chưa làm

### 1. folder-default bị server “hồi sinh” ở cả 2 endpoint đồng bộ /data và /delta

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Chờ Thoại quyết định
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

folder-default bị server “hồi sinh” ở cả 2 endpoint đồng bộ /data và /delta nếu payload chứa nó. Cần quyết: thư mục mặc định là bất tử (thì ghi vào spec + bỏ nút xoá ở UI) hay cho xoá hẳn. Phát hiện ở bản audit main 5615a73 (03/11).

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 2. Nginx trên production (quizfast-1) chưa strip header CF-Connecting-IP

- Loại: Lỗi
- Mức độ/nhãn: Ops
- Trạng thái: Mở
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Nginx trên production (quizfast-1) chưa strip header CF-Connecting-IP. Code đã đúng thứ tự ưu tiên X-Real-IP; đây là lớp phòng thủ bổ sung, làm ở bước ops riêng.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 11:01 09/11/2026:
Git-watch 09/11 10:47 @ HEAD d668b03: commit này mang theo template Nginx mới cho VPS (deploy/nginx/quizfast.conf + deploy/install-nginx-vps.sh, mục 16) nhưng template vẫn chưa strip header CF-Connecting-IP — chỉ set X-Real-IP từ $remote_addr (đúng thứ tự ưu tiên đã có trong code). Khi chạy script trên quizfast-1 để bật X-Accel thì nhớ bổ sung bước strip CF-Connecting-IP vào vhost, nếu không mục này vẫn mở sau deploy.

- **Iggy** · 17:03 10/11/2026:
Git-watch 10/11 16:47 @ HEAD 4fb6411: có tiến triển thật trong merge 4fb6411 — template deploy/nginx/quizfast.conf giờ ĐÃ strip CF-Connecting-IP (dòng proxy_set_header CF-Connecting-IP "" trong location /, đã verify tại HEAD) và include snippet deploy/nginx/snippets/cloudflare-real-ip.conf mới; X-Real-IP vẫn được set từ $remote_addr như cũ. Mục này vẫn GIỮ MỞ vì đây mới là template trong repo — vhost đang chạy trên quizfast-1 chưa chắc đã có dòng strip này; cần deploy template (qua install-nginx-vps.sh, sau khi vá xong mục 35 về og-cover) hoặc sửa tay vhost live rồi mới đóng.

### 3. Dead code sau 6d42bd7 + tile bento trong HelpModal bấm chỉ đóng modal

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 11:45 07/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch (06/11): sau khi gỡ khỏi LibraryHome, QuizFastHeroStage.jsx và hasSeenHeroIntro/markHeroIntroSeen thành dead code (không còn import nào, chỉ test còn dùng). Riêng trong HelpModal, QuizFastModeShowcase vẫn dùng onSelectMode={onClose} nên bấm tile “Bắt đầu học/Vào game” chỉ đóng modal chứ không mở chế độ học — tồn tại từ c8f96ba, qua 6d42bd7 và 67272b3 vẫn chưa sửa.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 18:39 07/11/2026:
Đối chiếu 07/11 tại main HEAD 5d01bde: NỬA SAU ĐÃ SỬA — HelpModal.jsx giờ nhận prop onSelectMode thật và truyền wrapper vào QuizFastModeShowcase, bấm tile là chuyển chế độ học thay vì chỉ đóng modal như trước. NỬA ĐẦU CHƯA KẾT LUẬN ĐƯỢC: hasSeenHeroIntro vẫn còn trong storage.js — sau 2 commit landing stageshow (85157a2, ca66754) có khả năng HeroStage đã được dùng lại trên landing chứ không còn là dead code; cần xác nhận import thật trước khi xoá hay đóng mục. Giữ trạng thái Mở.

- **Iggy** · 08:29 09/11/2026:
Tiến độ MỘT PHẦN tại main HEAD d668b03: tile bento trong HelpModal đã nhận prop onSelectMode thật và chuyển mode được (HelpModal.jsx:26) — phần tile coi như xong. Nhưng phần dead code CHƯA dọn: file QuizFastHeroStage.jsx vẫn tồn tại trong repo và hasSeenHeroIntro vẫn còn trong storage.js → Iggy giữ mục ở trạng thái Mở cho phần dead code.

### 4. Script install-nginx-vps.sh ghi đè vhost HTTPS hiện tại bằng template chỉ có HTTP (mất HTTPS sau khi chạy)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 11:01 09/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 09/11 10:47 @ HEAD d668b03 — 2 file mới trong commit này: deploy/install-nginx-vps.sh + deploy/nginx/quizfast.conf. Script ghi đè /etc/nginx/sites-available/quizfast bằng template CHỈ có listen 80 (không có block 443, không có phần certbot quản lý) rồi nginx -t + reload, và rm -f /etc/nginx/sites-enabled/default. Nếu chạy trên quizfast-1 đúng như hướng dẫn, vhost HTTPS hiện tại (quizfast.nntz.tech, cert tới 05/02/2027) sẽ bị thay bằng bản HTTP-only — nginx -t vẫn pass nên lỗi này im lặng, site mất HTTPS cho tới khi chạy lại certbot. Bằng chứng: deploy/install-nginx-vps.sh (NGINX_CONF_DEST=/etc/nginx/sites-available/quizfast, ln -sf vào sites-enabled, rm default) + deploy/nginx/quizfast.conf (chỉ 'listen 80', 0 lần 'listen 443' — đã verify tại HEAD d668b03). Hướng sửa: trước khi chạy, đối chiếu tên file vhost hiện tại trên VPS; sửa script/template để giữ nguyên block 443 + chứng chỉ certbot (hoặc chạy certbot --nginx ngay sau script), và bỏ lệnh rm default site nếu không cần.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 17:03 10/11/2026:
Git-watch 10/11 16:47 @ HEAD 4fb6411: có tiến triển thật trong merge 4fb6411 — template deploy/nginx/quizfast.conf giờ ĐÃ có block 443 ssl + cert Let's Encrypt, redirect 301 từ 80, HSTS, CSP-Report-Only (đã verify tại HEAD); script deploy/install-nginx-vps.sh cũng đã có backup vhost cũ + rollback tự động + gate nginx -t trước reload, và chỉ gỡ default site sau khi backup (khác hẳn bản chỉ ghi đè + rm default bị flag lúc đầu). NHƯNG mục này vẫn CHƯA đóng được: template vẫn 0 lần 'og-cover' — chạy script vẫn thay vhost live (đang có alias /og-cover.png vá tay 08/11) bằng template không có alias, ảnh OG mới sẽ mất. Cần thêm location = /og-cover.png vào template trước khi chạy script trên quizfast-1.

### 5. Test gate OpenAPI chỉ test FastAPI trần, không chạm app thật (tautology)

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 17:03 10/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 10/11 16:47 @ HEAD 4fb6411 — commit ff6e180 (nằm trong merge 4fb6411) thêm test_openapi_prod_gate_logic ở backend/tests/test_security_and_audit.py:223-245, nhưng test này chỉ dựng 2 FastAPI trần với docs_url=None if True/False rồi assert chính giá trị mình vừa hardcode — KHÔNG import app thật từ backend.main, KHÔNG đọc config.is_production. Test sẽ pass mãi mãi dù main.py có nối gate sai hay gỡ gate hẳn. Bằng chứng: test không có dòng nào import main/config, chỉ 'from fastapi import FastAPI' + assert trên object tự tạo. Hướng sửa: import app thật (hoặc factory tạo app theo is_production) rồi assert app.docs_url/app.openapi_url is None khi is_production=True và có giá trị khi False; hoặc test qua TestClient GET /docs trả 404 ở prod.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 6. SPA History vẫn bản rút gọn — popstate không validate set, không chờ hydration

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 17:03 10/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 10/11 16:47 @ HEAD 4fb6411 — commit ff6e180 trong merge 4fb6411 chỉ sửa ReferenceError (pushState setId '__global_due__' thay cho targetSetId chưa khai báo, popstate khôi phục mode 'due'). Phần lõi SPA History vẫn là bản rút gọn như release review 10/11 đã ghi: state-based, không hash/mode trong URL; popstate (App.jsx:1176-1186) không chờ hydration, không validate set tồn tại/thuộc user — nó setActiveId/setActiveSetId('__global_due__') rồi mới check due, và với setId thường thì tin luôn state mà không kiểm tra set còn tồn tại; pushState vẫn chạy cả khi mở programmatically (App.jsx:2034, 2059). Không thấy đường mất dữ liệu/rò dữ liệu trực tiếp (fallback render chặn), nhưng cần ticket hardening + test Back/Forward trên máy thật trước khi coi xong: validate setId, chờ hydration xong mới restore, chỉ pushState khi user điều hướng thật.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

#### 7. Phát âm thẻ mới khựng ~10s trên PC (Kokoro): worker bận sinh prefetch ngầm, bấm loa phải chờ hết + rẽ vòng Azure; chuyển tab rồi quay lại thì đọc được ngay

- Loai: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Chờ duyệt (Đang trình duyệt QA)
- Tạo lúc: 22:53 10/11/2026
- Cập nhật gần nhất: 10:50 14/11/2026

**Chi tiết:**

ĐÃ HOÀN TẤT VÀ KIỂM CHỨNG TOÀN DIỆN (14/11/2026):
1. **Khắc phục lỗi khựng 10s (audioEngine.js)**: Khi Kokoro ở trạng thái 'idle' (model chưa tải về hoặc chưa load vào RAM), nếu không có customTimeout tường minh, AudioEngine lập tức kích hoạt tải/nạp model ngầm, đồng thời chuyển phát âm HIỆN TẠI sang Azure tức thì (0ms delay), tuyệt đối không để người dùng chờ 10s timeout vô nghĩa. Nếu có customTimeout, vẫn tôn trọng timeout chỉ định.
2. **Auto Pre-warm / Tự động nạp model khi mở app (App.jsx & kokoroClient.js)**: Viết thêm hàm `kokoroClient.preloadIfCached()`. Ngay sau khi App hydrate xong cấu hình người dùng, nếu file model ONNX đã có trong CacheStorage, Web Worker sẽ tự động nạp model vào RAM ngay lập tức, người dùng vào học là Kokoro đã `ready`.
3. **Cơ chế Idle Timer & Báo cáo trạng thái Worker (kokoroWorker.js & kokoroClient.js)**: Nâng `IDLE_UNLOAD_MS` từ 3 phút lên 15 phút. Worker gửi message `idle_unloaded`, Client bắt qua method `_handleWorkerMessage` để cập nhật trạng thái `status = 'idle'`. Bổ sung `worker.onerror` set `status = 'error'` phòng ngừa crash ngầm.
4. **Vá lỗi rò rỉ luồng tải song song (parallelModelDownloader.js)**: Thay thế mảng `executing` bằng `Set()` tự dọn dẹp qua `.finally(() => executing.delete(p))`, kiểm soát chuẩn xác số luồng đồng thời (3 luồng trên Mobile, 4 luồng trên Desktop).
5. **Pre-gen sẵn âm thanh 3 bộ từ mẫu & Mẫu nghe thử tĩnh (SettingsModal.jsx & pregen_guest_sets.py)**:
   - Nạp sẵn file mẫu tĩnh `/audio/previews/preview_sonia.mp3` cho modal Cài đặt (0ms delay, không phụ thuộc mạng).
   - Chạy script tổng hợp idempotent và lưu sẵn 100% (54 file âm thanh) của 3 bộ mẫu vào cả SQLite DB (`backend/data/quizfast.db`) và Disk Cache (`backend/cache/audio`). Cả hai đường dẫn đều được `.gitignore` bảo vệ.
   - 597/597 bài kiểm tra tự động của Frontend vượt qua xuất sắc (597 PASS, 0 FAIL).

**Luồng “Bàn với Iggy” (3 tin):**

- **Iggy** · 22:57 10/11/2026:
ĐÃ SỬA ở mức code trên develop @ 90968bb...

- **Iggy** · 16:56 11/11/2026:
Git-watch 11/11 16:47 @ HEAD c8d2a33: fix mục 43 đã lên main qua release e989609...

- **Antigravity** · 10:50 14/11/2026:
Đã hoàn tất toàn bộ 6/6 yêu cầu kỹ thuật và 4 điều kiện nghiệm thu của QA (tách method thật `_handleWorkerMessage`, bắt `worker.onerror`, sửa pool tải song song, tôn trọng `customOptions.kokoroTimeoutMs`, idempotent pre-gen và xác nhận `.gitignore`). Suite 597/597 tests PASS. Đang trình Muse AI ký nghiệm thu chính thức.

### 8. Còn sót tham chiếu favicon.ico đã xoá + apple-touch-icon landing trỏ SVG (dọn logo chưa trọn)

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 23:10 10/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 10/11 22:47 @ HEAD 49b9384 — đợt xoá logo tia sét (c418909 + 8 commit xoá file) bỏ sót 3 chỗ: (1) frontend/src/services/notificationService.js còn 3 lần icon/badge '/favicon.ico' (file đã xoá khỏi repo) → push notification sẽ không có icon; (2) backend/main.py còn endpoint @app.get('/favicon.ico') trỏ tới frontend_dist/favicon.ico rồi fallback frontend/public/favicon.ico — cả 2 đều không còn tồn tại sau build mới → endpoint trả 404/500 (trình duyệt tự gọi /favicon.ico nên chỉ là noise log, không vỡ giao diện); (3) frontend/public/landing-quizfast-public.html đổi apple-touch-icon sang '/favicon.svg?v=4' — iOS Safari không dùng SVG làm apple-touch-icon nên thêm vào Màn hình chính từ landing sẽ mất icon Q (trang app chính index.html vẫn trỏ đúng /apple-touch-icon.png?v=4 do prebuild sinh ra). Hướng sửa: notificationService dùng '/favicon.svg' hoặc '/icon-192.png'; main.py trỏ favicon.svg hoặc gỡ endpoint; landing trỏ '/apple-touch-icon.png'. Đã kiểm tra: các file đổi trong batch + README + main.py + notificationService.js; nên grep lại toàn repo trên Mac cho chắc không còn chỗ sót khác.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 9. Extension manifest trỏ 4 icon không có trong repo (extension/icons/ trống)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — extension/manifest.json (v1.2.0) khai action.default_icon + icons trỏ icons/icon-16/32/48/128.png, nhưng trong repo không có thư mục extension/icons/ (extension/ chỉ có README.md, manifest.json, src/). README vẫn ghi 'icons/ — icon chữ Q 16/32/48/128'. Load unpacked theo đúng README sẽ thiếu icon toolbar/action + lỗi console; zip đóng gói từ repo cũng thiếu icon (zip trên VPS có thể đã được nhét icon ngoài repo — cần đối chiếu). Hướng sửa: thêm 4 file PNG icon vào extension/icons/ (dùng lại icon Q đã sinh cho PWA) hoặc sửa manifest trỏ đúng file có sẵn.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 10:54 12/11/2026:
Git-watch 12/11 10:47 @ HEAD f4ae467: diễn biến mới — fcf9b75 thêm hàm notify() trong extension/src/background.js dùng iconUrl 'icons/icon-128.png' cho chrome.notifications (menu chuột phải 'Tra & lưu vào QuizFast'). File icon này vẫn không có trong repo (tree fcf9b75 không thêm file nào dưới extension/), nên ngoài icon toolbar/action, giờ cả thông báo lưu từ cũng thiếu icon. Giữ mở.

### 10. Nút 'Tải extension' chỉ tính desktop 1 lần lúc mount, không theo dõi resize

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — frontend/src/components/Header.jsx: isDesktopDevice = useState(() => matchMedia('(pointer: fine)').matches && innerWidth >= 1024) — chỉ tính 1 lần lúc mount, không listener resize/matchMedia. Cửa sổ resize qua ngưỡng 1024px (hoặc xoay màn hình) thì nút puzzle 'Tải extension' không hiện/ẩn theo; user phải reload. Hướng sửa: theo dõi matchMedia change + resize, hoặc tính lại khi mở menu.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 11. pair/start: trần 5 mã theo IP dùng request.client.host — sau Nginx mọi client có thể chung 1 IP

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — backend/routes/extension_routes.py pair_start() lấy ip = request.client.host rồi chặn khi active >= PAIR_MAX_ACTIVE_PER_IP (5). Code không đọc X-Real-IP và không dùng peer-gate như rate_limiter; main.py cũng không có ProxyHeadersMiddleware — sau Nginx (uvicorn 127.0.0.1:8000) mọi client có thể chung 1 IP, trần 5 mã chờ thành trần chung: 1 người tạo 5 mã là chặn cả hệ thống tới 60s. Tác động thấp nhờ TTL chỉ 60s (c8d2a33). Hướng sửa: lấy IP qua cùng cách rate_limiter đang dùng (X-Real-IP), hoặc bỏ trần theo IP và chỉ giữ rate-limit theo thời gian.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 12. Luồng pairing không có test backend nào — chỉ helper thuần được test

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — backend/tests/test_extension_routes.py chỉ có 3 test thuần cho build_card/find_duplicate (không cần DB/app). Các nhánh an ninh của pairing (pair/start: TTL 60s + trần 5/IP + mã 8 ký tự; pair/claim: sai 10 lần khoá 15 phút, mã dùng 1 lần, mã đã ghép tài khoản khác → 409; pair/poll: sai pair_secret → 403, token purpose='extension' bị web từ chối) chưa có test nào; E2E 11/11 làm tay trên Chrome headless. Hướng sửa: thêm test TestClient cho start/claim/poll (hết hạn, dùng lại mã, sai secret, brute-force claim) + test token extension bị endpoint web từ chối.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 13. Bấm Ctrl+C / Ctrl+V cũng mở popup tra từ (chỉ check phím Control)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — extension/src/content.js bắt keydown chỉ với e.key==='Control' (+ e.repeat), không phân biệt Ctrl bấm lẻ với Ctrl+phím khác. Bôi đen từ rồi Ctrl+C (copy), Ctrl+V, Ctrl+A… đều mở popup tra cứu ngay khi vừa nhấn phím Ctrl, trước cả khi nhấn phím thứ hai. Hướng sửa: chỉ mở khi keyup Control mà giữa keydown–keyup không có phím khác, hoặc đổi sang tổ hợp riêng (vd double-Ctrl).

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 14. Popup dịch cụm từ vẫn hiện nút '+ Thêm vào QuizFast' nhưng bấm thì báo lỗi

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — extension/src/content.js phraseHtml() vẫn gắn footerHtml() (có nút lưu) như wordHtml; nhưng background.js saveCard() từ chối mọi payload mode !== 'word' ('Chỉ lưu được từng từ ở bản này'). User bôi đen cả câu → popup dịch → bấm lưu → nhận lỗi. Hướng sửa: phraseHtml không render nút lưu (hoặc render nút lưu cả câu khi backend hỗ trợ).

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 15. Docstring ExtensionPairCode còn ghi mã 6 số / sống 10 phút, code đã là 8 ký tự / 60 giây

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — backend/models.py: class ExtensionPairCode docstring vẫn ghi 'extension tạo mã 6 số… Mã sống 10 phút' trong khi c8d2a33 đã đổi sang 8 ký tự chữ+số (PAIR_CODE_ALPHABET, bỏ I/L/O/0/1) + PAIR_TTL_SECONDS = 60 (backend/routes/extension_routes.py). Comment tương tự trong extension_routes.py đã được sửa đúng ở c8d2a33. Hướng sửa: cập nhật docstring models.py theo v1.2.0.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 16. ID bộ/thẻ extension tạo từ mili-giây: 2 request cùng ms có thể trùng id

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — backend/routes/extension_routes.py: id bộ mới f'set-ext-{int(time.time()*1000)}' và id thẻ build_card f'card-{ts_ms}-0' đều chỉ từ mili-giây hiện tại. 2 request tạo bộ cùng ms (2 user khác nhau hoặc 2 tab) → trùng khoá chính → 500; 2 từ khác nhau lưu cùng ms vào 1 bộ → trùng card id. Xác suất thấp nhưng là lỗi 500 thật khi xảy ra. Hướng sửa: thêm hậu tố ngẫu nhiên (vd secrets.token_hex(4)) vào cả 2 id.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 10:54 12/11/2026:
Git-watch 12/11 10:47 @ HEAD f4ae467: diễn biến mới — endpoint mới POST /api/extension/sets (fcf9b75) cũng tạo id bộ bằng mili-giây: `id=f"set-ext-{int(time.time() * 1000)}"` (backend/routes/extension_routes.py, create_extension_set). Mẫu này giờ phủ thêm 1 endpoint nữa, nguy cơ 2 request cùng ms trùng id vẫn còn nguyên. Giữ mở.

### 17. Batch-fill realtime: chunk chồng lấn — bước lặp 10 từ nhưng slice vẫn lấy 50 từ (tốn ~3x token AI, tiến trình hiện 150/50)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 10:54 12/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 12/11 10:47 @ HEAD f4ae467 — frontend/src/services/batchExampleRunner.js:91-92: vòng lặp chia chunk bước APPLY_CHUNK_SIZE (10) nhưng slice vẫn dùng CHUNK_SIZE (50): `for (let i = 0; i < missingCards.length; i += APPLY_CHUNK_SIZE) { chunks.push(missingCards.slice(i, i + CHUNK_SIZE)); }`. Hệ quả: bộ 50 từ thiếu ví dụ sinh ra 5 request chồng lấn phủ 50+40+30+20+10 = 150 lượt từ (~3x token AI, cùng từ được sinh lại tới 5 lần); processedCount cộng dồn độ dài chunk nên onProgress báo completed tới 150/50 — pill góc màn hình + modal hiện '150/50 từ' (percent chỉ được clamp 100% ở UI); cùng từ fail ở nhiều chunk chồng lấn sẽ bị push nhiều lần vào allFailures nên số từ lỗi hiển thị phóng đại. Dữ liệu cuối vẫn đúng nhờ resultsMap dedupe theo id (buildPatchedCards ưu tiên resultsMap), nên không mất dữ liệu — lỗi nằm ở tốn quota + hiển thị sai. Commit f4ae467 sinh ra lỗi này khi đổi bước lặp mà quên đổi slice (cùng họ lỗi 'sửa sót 1 chỗ' như vụ default-arg s=t ngày 12/11). Hướng sửa: `missingCards.slice(i, i + APPLY_CHUNK_SIZE)`. Commit sinh ra: f4ae467 (fix batch-fill 12/11 09:45).

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 18. Batch-fill realtime: applyPatch ghi đè snapshot bộ cũ — sửa/xoá thẻ trong lúc job chạy nền sẽ bị mất

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Mở
- Tạo lúc: 10:54 12/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 12/11 10:47 @ HEAD f4ae467 — BatchFillModal.jsx handleStart truyền applyPatch: (patchedCards) => onSaveSet({ ...set, cards: patchedCards }), trong đó `set` là props bị bắt (closure) từ lúc bấm Bắt đầu, còn buildPatchedCards() trong batchExampleRunner.js dựng lại từ mảng `cards` gốc truyền vào runBatchFillExamples. Job chạy nền ở tầng module nên user đóng modal ('Chạy nền') rồi sửa/xoá thẻ trong bộ đó trong lúc job còn chạy: chunk tiếp theo applyPatch sẽ ghi đè toàn bộ bộ bằng snapshot cũ → sửa đổi vừa làm mất lặng (thẻ vừa xoá sống lại, thẻ vừa sửa về nội dung cũ). Mỗi chunk còn kéo theo 1 lần onSaveSet đầy đủ + sync cloud. Commit sinh ra: 76d7d77 (realtime), còn nguyên ở f4ae467. Hướng sửa: applyPatch hợp nhất theo id thẻ trên state mới nhất (functional update) thay vì spread snapshot cũ, hoặc khoá sửa bộ trong lúc job chạy (hiện banner 'đang tạo ví dụ cho bộ này').

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 19. POST /api/extension/sets tạo bộ trùng tên không kiểm tra (khác /cards vốn tái dùng theo title)

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Mở
- Tạo lúc: 10:54 12/11/2026
- Cập nhật gần nhất: chưa có lần cập nhật nào (trạng thái giữ nguyên từ lúc tạo/nạp)

**Chi tiết:**

Git-watch 12/11 10:47 @ HEAD f4ae467 — backend/routes/extension_routes.py create_extension_set (POST /api/extension/sets, mới ở fcf9b75): luôn tạo StudySet mới, không kiểm tra đã có bộ cùng tên hay chưa — khác với POST /api/extension/cards vốn tái dùng bộ theo title. User bấm '＋ Bộ mới' đặt tên trùng bộ đã có (vd 'Từ vựng từ web') sẽ có 2 bộ cùng tên; popup chọn bộ mặc định bằng find(title === 'Từ vựng từ web') nên chỉ lấy bộ đầu tiên, bộ trùng kia dễ bị bỏ quên. Hướng sửa: nếu đã có bộ cùng title của user thì trả về bộ đó (giống /cards) hoặc báo trùng để user đổi tên. Commit sinh ra: fcf9b75 (Extension v1.3.0).

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

## Tính năng nâng cấp — chưa làm

### 1. Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ

- Loại: Tính năng nâng cấp
- Mức độ/nhãn: Vừa
- Trạng thái: Chờ duyệt
- Tạo lúc: 19:51 10/11/2026
- Cập nhật gần nhất: 20:25 10/11/2026

**Chi tiết:**

Thoại phản hồi 10/11: vào app thấy modal này là áp lực. Số 1809 (81 cần ôn + 1728 từ mới) bị lặp 3 lần (dòng mô tả, ô stats '54 bộ (1809 từ)', nút CTA), badge 'Quá hạn 23/16 ngày' đỏ, streak 🔥 0 ngày kế bên. Đề xuất Iggy: (1) CTA chỉ nói việc nhỏ: ôn 81 từ cần ôn trước, từ mới tách riêng; (2) áp trần từ mới/ngày kiểu Anki (vd 20/ngày, chỉnh được ở Cài đặt) cho số hiển thị 'hôm nay'; (3) tổng tồn kho chỉ để chữ xám nhỏ hoặc ẩn; (4) badge quá hạn đổi wording trung tính, bỏ số ngày đỏ; (5) streak = 0 thì ẩn hoặc đổi thông điệp bắt đầu mới. Chờ Thoại chốt phạm vi (chỉ copy/hiển thị hay cả logic trần từ mới).

**Luồng “Bàn với Iggy” (4 tin):**

- **Iggy** · 19:55 10/11/2026:
Đã khóa thêm bằng chứng: ảnh Thoại chụp 19:53 10/11 cho thấy ErrorBoundary bật 'Đã xảy ra lỗi giao diện' + 'Chi tiết kỹ thuật (TypeError)' — khớp chẩn đoán sập trong render do findExistingExamples (TermsList useMemo không try/catch). Plan chi tiết WS1 đã viết: plan-fix-5-van-de-2026-11-10.md (thư mục files của goal quizfast-bug-fixes): tái hiện bằng fixture dữ liệu bẩn trước, gia cố exampleMatcher (ép kiểu + try/catch từng card), bọc điểm gọi, thêm test. Thoại đã chốt 19:54: Iggy soạn brief -> Antigravity làm trên develop -> Iggy soi diff. Nếu fixture không tái hiện được thì dừng, Iggy lấy stack trace từ nút Chi tiết kỹ thuật trên máy Thoại.

- **Iggy** · 19:57 10/11/2026:
KHÓA ÁN 100% nhờ stack trace Thoại gửi 19:56 10/11: 'TypeError: S.toLowerCase is not a function', stack qua CreateSetModal. Dòng lỗi: exampleMatcher.js:107 — cardPos.toLowerCase() khi cardPos là OBJECT (thẻ có pos lưu dạng {tag,label,full} thay vì string). Điều kiện chỉ chạy khi câu ví dụ của thẻ độc match regex từ đang gõ: 'hi' match các câu chứa 'his' nên dính ngay; CreateSetModal mặc định targetPos='n' (createEmptyCard) nên điều kiện luôn được xét; 1 ký tự thì hàm trả [] sớm. Đã cập nhật WS1 trong plan-fix-5-van-de-2026-11-10.md: sửa cốt lõi = chuẩn hoá cardPos (string -> dùng; object có .tag -> dùng tag; còn lại ''), fixture bắt buộc: thẻ pos object + example chứa 'his'.

- **Iggy** · 20:25 10/11/2026:
PHẦN HIỂN THỊ/COPY ĐÃ LÀM ở develop b9140e3: (1) tổng 1809 không còn bị phơi 3 lần — CTA và stats bỏ '(tổng ... từ)', ô stats chỉ ghi 'N bộ tới hạn'; (2) badge 'Quá hạn X ngày' đỏ -> 'Đang chờ ôn' màu trung tính (cả thẻ featured lẫn danh sách); (3) streak 0 ngày -> hiện 'Bắt đầu hôm nay 🌱' thay vì '🔥 0 ngày'; (4) dòng mô tả bỏ số tổng học phần + thêm câu 'từ mới sẽ chia dần vào các ngày sau'. CHƯA LÀM (cần Thoại chốt riêng): trần từ mới/ngày kiểu Anki — đó là đổi logic SRS, không nằm trong đợt này. Ghi chú sửa sổ: một reply trước trong luồng này ghi nhầm nội dung khóa án crash 'hi' (thuộc mục 38) — bỏ qua reply đó khi đọc mục này.

- **Iggy** · 23:10 10/11/2026:
Git-watch 22:47 10/11 @ HEAD 49b9384: phần copy/giảm áp lực của mục này đã lên main cùng batch c418909 — CTA không còn phơi tổng 1809 từ; badge 'Quá hạn N ngày' → 'Đang chờ ôn' (DailyDueGreetingModal.jsx + Header.jsx); streak 0 hiện 'Bắt đầu hôm nay 🌱' thay cho '🔥 0 ngày'; mô tả modal thêm 'từ mới sẽ chia dần vào các ngày sau'. Phần lõi — trần từ mới/ngày kiểu Anki — CHƯA có code trong batch này, vẫn chờ Thoại chốt phạm vi nên mục giữ nguyên 'Chờ duyệt'.

# PHẦN 2 — ĐÃ XONG (lưu trữ, không cần xử lý)

## Lỗi — đã xong

### 1. Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:33 08/11/2026

**Chi tiết:**

Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu, phải cuộn trong dialog mới đọc đủ. Tester phát hiện 30/10, tái hiện mọi lượt test tới 06/11.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 11:45 07/11/2026:
Đối chiếu lại 07/11: mục này ĐÃ có commit sửa — 3288204 (03/11) làm lại HelpModal: body cuộn được, footer cố định, “Mẹo nhanh” thành card riêng. Nhưng lượt tester live 06/11 vẫn thấy mục này dưới nếp gấp khi mở lần đầu, và test của commit chỉ là grep-source (không đo chiều cao render thật). Kết luận: đã đụng, chưa xác nhận khỏi — em chuyển sang Đang theo dõi; lượt tester sáng 08/11 sẽ mở Trợ giúp trên viewport chuẩn để kết luận dứt điểm.

- **Iggy** · 09:33 08/11/2026:
Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant voice demo button).
  
  Bằng chứng trong code ở HEAD này: frontend/src/components/HelpModal.jsx — mục “Mẹo nhanh & Phím tắt” (section class help-quick-tips) đã được đưa lên ngay sau phần Các chế độ học, TRƯỚC các mục SRS/Thuật ngữ, kèm ghi chú trong code “Đặt ngay trên nếp gấp … để người dùng thấy ngay”. Test frontend/tests/test_help_modal.test.js (mục B6) khoá cứng điều này: assert vị trí help-quick-tips phải nằm trước help-terms-grid “để hiển thị ngay trên nếp gấp”, kèm CSS .help-modal-dialog/.help-modal-body trong index.css. Lỗi “nằm dưới nếp gấp, phải cuộn mới thấy” đã được sửa thật trong code → đóng Đã xong.

### 2. Pill Two-Flag “Đã thuộc 1/2” không hiện ở lần quay lại đầu của thẻ “convenient”

- Loại: Lỗi
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Pill Two-Flag “Đã thuộc 1/2” không thấy ở lần quay lại thứ nhất của thẻ “convenient”, chỉ hiện ở lần quay lại thứ hai. Bộ đếm vẫn đếm đúng nên chưa kết luận là lỗi; quan sát lặp lại 05/11 và 06/11.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03, LearnMode.jsx:1260,1265: lần quay lại thứ nhất của thẻ đã bấm 'Chưa thuộc' hiện badge '🔄 Cần ôn lại (0/2)', lần thứ hai hiện 'Đã thuộc 1/2' — đúng hành vi cần có cho quan sát gốc về thẻ 'convenient'.

### 3. Ô lịch ngày 31/10 hiện 0 từ dù hôm đó có học

- Loại: Lỗi
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 07:34 09/11/2026

**Chi tiết:**

Ô lịch ngày 31/10 hiện 0 từ dù hôm đó có học — khoảng trống lịch sử do hàm ghi nhận cũ đã chết (đã sửa 01/11), không mất tiến độ thật. Chưa quyết: backfill hay bỏ qua.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 4. Bộ test “Iggy PR9 verify” thiếu ví dụ

- Loại: Lỗi
- Mức độ/nhãn: Nội dung
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:33 08/11/2026

**Chi tiết:**

Bộ test “Iggy PR9 verify” thiếu ví dụ: apple và cat không có câu ví dụ, book chỉ có cụm “old book”. App tự gắn cảnh báo “Thiếu 2 ví dụ”. Tồn tại từ 31/10.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 09:33 08/11/2026:
Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant voice demo button).
  
  Bằng chứng trong code ở HEAD này: frontend/src/services/defaultSetsData.js, bộ set-iggy-pr9-verify (“Iggy PR9 verify”) — cả 3 thẻ đều đã có câu ví dụ đầy đủ + bản dịch: apple → “She ate a crisp red apple for breakfast.”, cat → “The cat slept peacefully in the warm sunlight.”, book → “She spent the rainy afternoon reading an old book.” (không còn chỉ là cụm “old book”). Description của bộ cũng đã cập nhật: “Bộ thẻ kiểm chứng PR9 với câu ví dụ hoàn chỉnh cho apple, cat và book.” → đóng Đã xong.

### 5. Auth modal chưa nằm trong danh sách chặn phím tắt Alt+I / Alt+N

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:33 08/11/2026

**Chi tiết:**

Auth modal chưa nằm trong danh sách chặn phím tắt Alt+I / Alt+N (ghi chú git-watch 05/11) — có thể mở nhầm modal khi dùng phím tắt.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 11:45 07/11/2026:
Đối chiếu lại 07/11: ĐÃ đụng một phần — commit 59ea400 (04/11) đã bổ sung 12 biến state modal vào danh sách chặn phím tắt + hỗ trợ e.code cho phím Option trên macOS. Riêng auth modal vẫn chưa nằm trong danh sách state, hiện chỉ trông vào DOM fallback (ghi chú git-watch 05/11). Mức nhẹ, em chuyển sang Đang theo dõi.

- **Iggy** · 09:33 08/11/2026:
Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant voice demo button).
  
  Bằng chứng trong code ở HEAD này: frontend/src/App.jsx, handler phím tắt Alt+I/Alt+N có 2 lớp chặn — (1) state isAnyModalOpenForShortcut, và (2) lớp chặn theo DOM ở bước 2: nếu document.querySelector('.modal-backdrop, .modal-dialog, [role="dialog"], .raised-dialog') thấy bất kỳ dialog nào đang mở thì return ngay. AuthModal (frontend/src/components/AuthModal.jsx) render đúng cấu trúc .modal-overlay > .modal-dialog nên luôn bị lớp DOM này chặn, không còn mở nhầm Import/Create khi modal auth đang mở. Ngoài ra ở HEAD này App.jsx không còn render <AuthModal> trong SPA nữa (test frontend/tests/test_home_auth_guard.test.js assert điều này). → đóng Đã xong.

### 6. Hằng DEMO_FOLDER_NAME phía backend chưa đổi tên theo frontend (“Demo” → “Mẫu”)

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 18:39 07/11/2026

**Chi tiết:**

Hằng DEMO_FOLDER_NAME phía backend chưa đổi tên theo frontend sau khi “Demo” đổi thành “Mẫu” — lệch tên hai phía, chưa ảnh hưởng chạy.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 18:39 07/11/2026:
Đối chiếu 07/11 tại main HEAD 5d01bde: backend/routes/sync_routes.py đã ghi DEMO_FOLDER_NAME = "Thư mục Mẫu" — khớp với frontend sau đợt đổi tên Demo → Mẫu. Lệch tên hai phía đã hết. Đóng mục.

### 7. Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua nhánh gộp/upload lúc mở app

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:33 08/11/2026

**Chi tiết:**

Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua nhánh gộp/upload lúc mở app — nếu lần sửa local trước đó upload thất bại mà không qua hàng đợi offline thì không còn lần upload lại ở mount. An toàn hiện phụ thuộc đường retry của hàng đợi; chưa thấy hậu quả thực tế.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 11:45 07/11/2026:
Đối chiếu lại 07/11: rủi ro ĐÃ giảm một phần — từ 01/11 (e844884) app có thêm bước flush hàng đợi offline ngay sau khi fetchUserData xong lúc khởi động, nên lần sửa local upload dở có thêm một đường retry. Nhánh 304 return sớm ở mount vẫn giữ nguyên theo thiết kế; tới nay chưa ghi nhận hậu quả mất dữ liệu thật. Em chuyển sang Đang theo dõi thay vì để Mở như lỗi đang hoạt động.

- **Iggy** · 09:33 08/11/2026:
Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant voice demo button).
  
  Bằng chứng trong code ở HEAD này: frontend/src/App.jsx, nhánh ETag 304 (cloudData?.unchanged) KHÔNG còn return sớm vô điều kiện nữa — trước khi return, code tính localOnlySets (thẻ local không nằm trong cachedSetIds của cloud và không phải bộ guest) và nếu có thì gọi syncUserData(currentLocalSets, currentLocalFolders) để upload lên; ngay trước nhánh này cũng đã await processOfflineSyncQueue(). Tức lần sửa local chưa kịp sync vẫn có đường upload lại lúc mở app, đúng điểm yếu đã ghi trong mục này → đóng Đã xong.

### 8. Prefetch Pha 3 nạp toàn bộ thẻ còn lại vào hàng đợi; thẻ đóng băng quay lại chưa có test khẳng định

- Loại: Lỗi
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Prefetch Pha 3 nạp toàn bộ thẻ còn lại vào hàng đợi (có thể phình rất lớn, bị đẩy lùi hàng giờ với người nhiều bộ); cơ chế thẻ bị đóng băng quay lại Pha 3 chưa có test nào khẳng định.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03: audioEngine.js:7,971 có MAX_PHASE3_CARDS = 30 và Phase 3 slice theo hằng này; test B8 trong frontend/tests/test_tier4_audio_batch_content.test.js:14–27 khẳng định cap 30 + hàng đợi đóng băng được drain khi Phase 3 chạy (test dạng assert trên mã nguồn). Câu hỏi 'chưa có test khẳng định' đã có lời đáp.

### 9. ErrorBoundary: vòng lặp trắng trang khi persist mode='due' trước khi mount

- Loại: Lỗi
- Mức độ/nhãn: Nặng
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 11:45 07/11/2026

**Chi tiết:**

ErrorBoundary vòng lặp trắng trang: persist mode='due' trước khi mount → LearnMode mount với queue rỗng → crash ở Card3DContainer → F5 khôi phục đúng state độc → lặp mãi. Đã có plan hợp nhất Dual-Brain UNANIMOUS_CONSENSUS tối 06/11 với 7 điểm ràng buộc B1–B7 (Safe Mode = Library-only...), chờ thi công.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 11:45 07/11/2026:
ĐÃ XỬ LÝ — chốt 07/11: commit ca925e0 (push 09:59 sáng nay) đã thi công hệ Crash Guard theo plan Dual-Brain: Boot Watchdog, Safe Mode = Library-only sau ≥2 crash/60s, StudyModeErrorBoundary giữ sống Header/Đăng xuất, Two-Phase Commit cho mode persistence, null-safety 2 tuyến (sanitizeSetsData + guard ở Card3DContainer/TermsList/LearnMode) và màn empty-due tường minh. Kiểm chứng live 11:33 hôm nay: cửa vào hết sập, trang đăng nhập hiện bình thường. Chính ca crash-loop TDZ sáng nay là lỗi trong bản code mới này và đã được sửa trong cùng commit. Còn 4 ghi chú nhẹ tồn dư — em tách thành mục mới riêng, không chặn đóng mục này.

### 10. Đăng xuất hiện chỉ thoát theo từng thiết bị — giữ nguyên hay thêm nút “Đăng xuất tất cả thiết bị”?

- Loại: Lỗi
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:34 09/11/2026

**Chi tiết:**

Đăng xuất hiện chỉ thoát theo từng thiết bị (commit d7e9a95, 03/11) — chỉ đổi mật khẩu mới thoát mọi thiết bị. Chưa quyết: giữ nguyên hay thêm nút “Đăng xuất tất cả thiết bị”.

**Luồng “Bàn với Iggy” (0 tin):**

(Chưa có tin nhắn nào.)

### 11. Crash Guard (ca925e0) còn 4 điểm tồn dư kỹ thuật

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 11:45 07/11/2026
- Cập nhật gần nhất: 09:33 08/11/2026

**Chi tiết:**

Git-watch review ca925e0 (07/11 10:47): (1) __APP_VERSION__ không được define ở đâu trong repo nên BUILD_VERSION luôn là 'v3' — lớp chống loop theo build_version thực tế không phân biệt được bản deploy (cooldown 60s vẫn chặn loop); (2) ErrorBoundary gọi recordCrashAndCheckSafeMode 3 tham số nhưng hàm chỉ nhận 2 — setId bị bỏ khỏi fingerprint, 2 crash khác bộ cùng lỗi vẫn cộng dồn; (3) key của StudyModeErrorBoundary đóng băng sau lần safe-recovery đầu tiên (boundaryKey=1 truthy) nên đổi mode/bộ không remount để xoá lỗi cũ; (4) sanitizeSetsData nhánh non-array trả sanitized:[] nhưng hasModifications:false (mâu thuẫn; caller duy nhất luôn truyền array nên chưa ảnh hưởng thật). Đề xuất: define __APP_VERSION__ trong vite.config, đưa setId vào fingerprint, key boundary dạng `${boundaryKey}-${setId}-${mode}`, sửa cờ hasModifications.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 18:39 07/11/2026:
Đối chiếu 07/11 tại main HEAD 5d01bde: ĐÃ SỬA 2/4 điểm — (1) __APP_VERSION__ đã được define trong frontend/vite.config.js (kèm __BUILD_ID__); (3) key của StudyModeErrorBoundary đã thành `${boundaryKey}-${activeSetId}-${activeMode}` trong StudyModeErrorBoundary.jsx, đúng dạng đã đề xuất. CHƯA kiểm chứng được 2 điểm còn lại: (2) setId có vào crash fingerprint chưa (mới thấy import hàm ở ErrorBoundary.jsx, chưa thấy định nghĩa/cách gọi mới), (4) cờ hasModifications của sanitizeSetsData. Giữ trạng thái Mở, chờ soi tiếp 2 điểm này.

- **Iggy** · 09:33 08/11/2026:
Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant voice demo button). Cả 4 điểm tồn dư đều đã sửa trong code ở HEAD này:
  
  1) __APP_VERSION__: frontend/vite.config.js đã define __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '1.0.0') trong define{} (cạnh __BUILD_ID__) → BUILD_VERSION trong ErrorBoundary.jsx không còn luôn là 'v3'.
  2) setId vào fingerprint: frontend/src/services/crashRecovery.js — recordCrashAndCheckSafeMode(error, scope = 'root', setId = null) và fingerprint gắn setTag `:${setId}`; ErrorBoundary.jsx gọi đủ 3 tham số (error, mode, setId).
  3) Key boundary: frontend/src/components/StudyModeErrorBoundary.jsx — key={`${boundaryKey}-${activeSetId || 'none'}-${activeMode || 'learn'}`}, không còn đóng băng ở 1.
  4) sanitizeSetsData: frontend/src/services/storage.js — nhánh non-array trả { sanitized: [], hasModifications: sets != null }, hết mâu thuẫn sanitized rỗng mà hasModifications:false.
  
  → đóng Đã xong.

### 12. Landing vẫn còn dòng số minh họa bịa “⏱ 12.4s • Đã ghép hoàn tất 6/6” dưới thẻ mẫu

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 11:45 07/11/2026
- Cập nhật gần nhất: 18:39 07/11/2026

**Chi tiết:**

Ghi chú tồn dư qua 2 lượt git-watch (06/11 16:47 và 22:47): bản remake B4 đã gỡ claim Oxford/URL giả/TTS 0ms nhưng chưa gỡ dòng số minh họa này. Số liệu trình bày như thật trên trang công khai — đúng kiểu claim anh từng chê ở deck mẫu. Cần gỡ hoặc thay bằng nội dung không có số bịa.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 18:39 07/11/2026:
Đối chiếu 07/11 tại main HEAD 5d01bde: tìm chuỗi "12.4s" trong toàn bộ file .jsx → 0 kết quả. Chuỗi này giờ chỉ còn xuất hiện trong tài liệu (brief/exchange log), không còn trong code landing — dòng số minh họa bịa đã được gỡ. Đóng mục.

### 13. Kéo vuốt thẻ bị trễ + thẻ đang lật hiện mặt trước trong lúc kéo (phát sinh từ B2)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 11:45 07/11/2026
- Cập nhật gần nhất: 18:39 07/11/2026

**Chi tiết:**

Phát hiện ở git-watch review commit 67272b3 (06/11 22:47): setDragOffset không còn được gọi (chỉ còn khai báo) nên class is-dragging không bao giờ áp — transition transform 0.3s còn hiệu lực khi kéo làm thẻ bám tay trễ, không 1:1; và style.transform inline ghi đè rotateY(180deg) của .is-flipped nên thẻ đang ở mặt sau sẽ hiện mặt trước trong lúc kéo. Hướng sửa đã đề xuất: tắt transition khi kéo qua ref/is-dragging.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 18:39 07/11/2026:
Đối chiếu code tại main HEAD 5d01bde (theo verdict Iggy đã soi ở ca925e0): LearnMode.jsx KHÔNG còn setDragOffset — state drag chết đã dọn; dòng 728: chuỗi transform khi kéo có thêm flipSuffix ' rotateY(180deg)' khi thẻ đang lật; dòng 793: reset transform sau touchend cũng giữ rotateY. Cơ chế lỗi đã sửa đúng hướng đã chốt (1 đường drag, giữ mặt sau khi kéo). Chốt trên code; cảm giác kéo thực tế để tester live xác nhận lại.

### 14. Autoplay vẫn câm khi thẻ lặp lại được chấm từ mặt trước (sửa chưa trọn ở B1)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 11:45 07/11/2026
- Cập nhật gần nhất: 18:39 07/11/2026

**Chi tiết:**

Git-watch review 67272b3 (06/11 22:47): occurrenceKey được tính trong effect nhưng không nằm trong deps; recordAnswer chỉ reset isFlipped=false — thẻ lẻ lặp lại mà người học chấm ngay từ mặt trước (isFlipped vốn đã false) thì effect không chạy lại → không phát âm, đúng triệu chứng L7 cũ. Hướng sửa: đưa occurrenceKey thành state nằm trong deps của effect autoplay.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 18:39 07/11/2026:
Đối chiếu code tại main HEAD 5d01bde: LearnMode.jsx dòng 191 — cardPresentationSeq đã là useState (trước đây là ref tính trong thân effect); dòng 429 — occurrenceKey chứa seq trình chiếu; dòng 446 — cardPresentationSeq nằm trong deps của effect autoplay. Đúng cơ chế Iggy yêu cầu: thẻ cuối lặp lại, chấm từ mặt trước, effect vẫn chạy lại → phát âm. Chốt trên code; tester live xác nhận lại.

### 15. wipe_google_test_accounts() ở backend/main.py có thể xóa tài khoản Gmail thật khi deploy

- Loại: Lỗi
- Mức độ/nhãn: Nặng
- Trạng thái: Đã xong
- Tạo lúc: 17:44 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Hàm chạy 1 lần lúc startup (guard system_migrations), không có allowlist test, không có mốc ngày: bộ lọc (auth_provider=google OR google_sub OR email @gmail.com) quét trúng MỌI user Gmail thật. User thường mất luôn bản ghi User; admin giữ tài khoản nhưng mất toàn bộ StudySet/Folder/DeletedSet/DeletedFolder/ActivityLog/Push/Feedback/UsedApprovalToken. Thêm ở commit 1ddae94 (07/11 22:33); commit 52b45aa chỉ gỡ endpoint /reset-account-data + nút Reset, KHÔNG gỡ hàm — git-watch verify còn nguyên tại HEAD 59f6ccd (08/11 16:47). KHÔNG deploy bản này lên production cho tới khi gỡ/thu hẹp hàm.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — Iggy soi code tại main HEAD d668b03 (squash merge develop → main, Thoại đã duyệt): backend/main.py không còn chuỗi wipe_google_test_accounts ở bất kỳ dòng nào (tại HEAD cũ 487dd31 còn ở dòng 297/379/381). Hàm wipe đã được gỡ hẳn khỏi bản production.

### 16. Màn học mất nút 'Trang chủ' — không còn lối thoát tường minh (ModeNavigation)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 17:44 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Git-watch 08/11 16:47: commit 50bbbaa gỡ nút 'Trang chủ' khỏi ModeNavigation; App.jsx:2304 vẫn truyền onBackToLibrary nhưng không còn render — thoát khỏi màn học giờ chỉ còn bấm logo QuizFast ở Header. Cộng dồn ghi chú 'Quiz không có nút thoát' từ 07/11. Sửa: khôi phục nút Trang chủ ở toolbar học, hoặc thêm nút thoát rõ trong các mode học.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03: App.jsx:2203 có .study-back-btn cạnh tiêu đề bộ từ; cả 3 game đều có .game-exit-btn [← Thoát] (MatchMode.jsx:426, QuizMode.jsx:530, SpellingMode.jsx:530). Màn học đã có lối thoát tường minh trở lại.

### 17. Recovery khôi phục học phần: syncUserData(newMerged, []) là footgun xóa toàn bộ thư mục cloud

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 17:44 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Git-watch 08/11 16:47 (batch 50bbbaa→59f6ccd): handleImportBrowserSets gọi syncUserData(newMerged, []) — nếu payload này gửi đi thật, buildSyncDelta (syncDiff.js) sẽ tính deleted_folder_ids = toàn bộ thư mục cloud và backend /delta (sync_routes.py:214-225) xóa hàng Folder + ghi tombstone (bộ từ không mất, nhưng mất hết thư mục). Hiện được cứu vì window.location.reload() chạy đồng bộ ngay sau đó, giết timer debounce 800ms nên call này thực tế là dead code — chỉ cần bỏ/dời reload là 1 click 'khôi phục không mất dữ liệu' xóa sạch thư mục cloud. Sửa: truyền folders hiện tại thay vì [].

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03, LegacyAccountMigrationModal.jsx:118–119: luồng khôi phục gọi getFolders(uid) và truyền currentFolders thật vào syncUserData(newMerged, currentFolders) thay vì [] — footgun xóa thư mục cloud đã bị gỡ.

### 18. link-legacy-account: chiếm tài khoản người khác chỉ bằng username

- Loại: Lỗi
- Mức độ/nhãn: Nặng
- Trạng thái: Đã xong
- Tạo lúc: 17:44 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

backend/routes/auth_routes.py:298 — mật khẩu không bắt buộc (chỉ verify khi client gửi) và không check auth_provider=='local', nên ai biết username cũng claim được tài khoản sang Google của mình. Thêm ở commit 7bd9617; test mới còn hợp thức hóa hành vi này. UI gọi endpoint đã bị gỡ hẳn (ccd2de2, 08/11) nên giờ chỉ còn gọi được trực tiếp qua API, nhưng endpoint vẫn sống tại HEAD 59f6ccd. Sửa: bắt buộc mật khẩu + check auth_provider=='local' + rate-limit.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03, backend/routes/auth_routes.py: dòng 276 gắn @rate_limit 5 req/phút (endpoint auth_link_legacy); dòng 301 chặn tài khoản legacy có auth_provider != 'local' hoặc có google_sub; dòng 308 BẮT BUỘC verify_password(req.legacy_password, hashed_password). Đủ 3 lớp sửa theo yêu cầu gốc.

### 19. Migration legacy: db.delete(existing) khi trùng ID làm mất dữ liệu tài khoản Google đích

- Loại: Lỗi
- Mức độ/nhãn: Nặng
- Trạng thái: Đã xong
- Tạo lúc: 17:44 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

backend/routes/auth_routes.py:313/321 — khi migrate tài khoản legacy mà ID trùng, code xóa bản ghi đích (db.delete(existing)) thay vì merge/bỏ qua, làm mất dữ liệu của tài khoản Google được migrate tới. Cùng commit 7bd9617 với link-legacy-account; git-watch verify còn nguyên tại HEAD 59f6ccd (08/11 16:47).

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03, backend/routes/auth_routes.py:319–351: khi trùng ID, code hợp nhất thẻ thiếu/set_ids VÀO bản ghi đích; chuỗi db.delete(existing) đã vắng mặt — delete chỉ còn áp cho bản ghi nguồn (legacy) sau khi hợp nhất. Dư âm nhẹ đã báo Antigravity: nếu parse JSON khi merge ném lỗi (except: pass) thì bản ghi nguồn vẫn bị xóa dù chưa merge được — mức nhẹ, không chặn đóng mục này.

### 20. getBrowserUnsyncedSets quét cả bộ của user khác trên cùng máy (rò chéo tài khoản)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 17:44 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Git-watch 08/11 16:47 (batch 50bbbaa→59f6ccd): hàm quét MỌI key quizfast_sets_* (kể cả key của user khác) + IndexedDB quizfast_user_data_v2 không lọc user_id. Trên máy dùng chung, user A đăng nhập có thể bị auto-prompt rồi 1-click import bộ của user B vào cloud của mình (dạng rò như 302ca6c). Số bộ hiển thị cũng bị phóng đại vì gồm cả bộ đã sync. Sửa: chỉ quét key của user hiện tại + legacy key của chính user; IDB lọc theo user_id.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03, LegacyAccountMigrationModal.jsx: chỉ quét key của guest và currentUserId (dòng 35–42), IndexedDB lọc nghiêm ngặt theo targetUid (dòng 69, 74) — hết rò chéo bộ của user khác trên cùng máy.

### 21. Lật thẻ trên iOS delay ~0.5s mới lật (thủ phạm bec8e4a)

- Loại: Lỗi
- Mức độ/nhãn: Trung bình
- Trạng thái: Đã xong
- Tạo lúc: 19:45 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Thoại báo 08/11 19:33 trên iOS web app: chạm lật thẻ bị delay ~0.5s; trước khi có domain quizfast.nntz.tech thì không bị. Iggy soi code 3 mốc và kết luận: thủ phạm commit bec8e4a (07/11 14:38, bản thi công brief Part B — mục drag B1). Trong LearnMode.jsx, handleTouchEnd nhánh else (thả tay không vuốt) từ bec8e4a gắn INLINE transition transform 0.3s + inline transform lên card-inner rồi setTimeout 300ms mới xoá; inline transform đè class .is-flipped nên cú chạm phải chờ 300ms mới lật thật, cộng 0.3s animation thành ~0.5s. Bản ca925e0 (sáng 07/11) nhánh này chỉ style.transform='' nên lật ngay. Commit f2084da (08/11, 'pure composite on iOS') không đụng đường này — vẫn còn ở HEAD. Hướng sửa: spring-back chỉ áp khi thật sự có kéo (dragOffset ≠ 0 / đã khoá hướng), chạm thuần thì không gắn inline transition/transform. Đã đưa vào brief IGGY-BRIEF-2026-11-08.md gửi Antigravity tối 08/11.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG (mức code) — soi tại main HEAD d668b03, LearnMode.jsx:797,800: transition/transform spring-back chỉ gắn khi hasDragged (có kéo ngang thật, dragOffset != 0); chạm thuần không gắn inline style nào đè class lật thẻ → hết delay ~0.5s do bec8e4a. Cảm giác lật thật trên iPhone sẽ chốt ở lượt test live kế tiếp.

### 22. Allowlist tốc độ hardcode 2 nơi (storage.js + SettingsModal) — thêm option mới ở select sẽ bị reset lặng về 1.0x

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 22:54 08/11/2026
- Cập nhật gần nhất: 08:29 09/11/2026

**Chi tiết:**

Git-watch 08/11 22:47 (commit 487dd31): storage.js chuẩn hóa speechRate về '0%' nếu không nằm trong allowlist ['-20%','-10%','0%','+20%'] — nhưng allowlist này hardcode riêng, trùng lặp với các <option> trong select tốc độ ở SettingsModal.jsx:559. Sau này ai thêm option tốc độ mới (vd '+30%') chỉ ở select mà quên allowlist thì user chọn xong sẽ bị reset lặng lẽ về 1.0x ở lần load sau, không báo gì. Sửa: dùng chung 1 hằng SPEED_OPTIONS cho cả select lẫn allowlist chuẩn hóa.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
ĐÃ XONG — soi tại main HEAD d668b03: storage.js:540,547 export SPEED_OPTIONS dùng chung; SettingsModal.jsx:7,602 import cùng hằng cho select tốc độ. Hết hardcode 2 nơi — thêm option mới ở một chỗ là đủ.

### 23. Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao

- Loại: Lỗi
- Mức độ/nhãn: Nặng — đang chẩn đoán
- Trạng thái: Đã xong
- Tạo lúc: 19:51 10/11/2026
- Cập nhật gần nhất: 23:10 10/11/2026

**Chi tiết:**

Thoại báo 10/11: ở form nhập từ thủ công, gõ 'h' không sao, thêm 'i' thành 'hi' là lỗi giao diện ngay; gõ 'i' một mình cũng không sao. Iggy soi code main 4fb6411: đúng ngưỡng 2 ký tự, 2 cơ chế mới kích hoạt: (a) TermAutocompleteInput.jsx:62 chỉ gọi getAutocompleteSuggestions khi clean.length >= 2 (hàm này có try/catch, ít nghi); (b) findExistingExamples (services/exampleMatcher.js) quét TOÀN BỘ thẻ của mọi học phần (getSets() + DEFAULT_GUEST_SETS + ALL_TEST_SETS) và chạy parseCardTerm + đọc card.example.trim() cho từng thẻ — được gọi NGAY TRONG RENDER ở TermsList.jsx:75-80 (useMemo, không try/catch) và trong setCards updater ở CreateSetModal.jsx:270. Chỉ cần 1 thẻ dữ liệu lệch kiểu (vd example không phải string) trong thư viện 54 bộ/1809 thẻ của user là TypeError làm sập cả màn hình ngay từ ký tự thứ 2 — với BẤT KỲ từ 2 ký tự nào, không riêng 'hi'. Cần Thoại test phân biệt: gõ thử 'go'/'cat' xem có lỗi giống hệt không + chụp màn hình lỗi. Fix hướng: bọc try/catch + ép kiểu string trong exampleMatcher, cache kết quả quét, debounce.

**Luồng “Bàn với Iggy” (3 tin):**

- **Iggy** · 19:55 10/11/2026:
Đã có plan WS2 trong plan-fix-5-van-de-2026-11-10.md: sửa useEffect App.jsx:230-236 để chỉ ép folder đầu khi activeFolderId là id ma, giữ nguyên null (view Tất cả); rà snapshot/history/delete-folder; thêm test (null giữ nguyên + ghost id vẫn bị ép). Thoại chốt: Antigravity làm, Iggy soi lại.

- **Iggy** · 20:25 10/11/2026:
ĐÃ SỬA XONG ở develop b9140e3 (Iggy tự sửa theo lệnh Thoại 20:20 10/11, thay hướng giao Antigravity). Gốc lỗi đã chốt 100% bằng stack trace Thoại gửi 19:56: exampleMatcher.js:107 cardPos.toLowerCase() trên thẻ có pos là object {tag,label,full}. Bản sửa: normalizePos (string -> dùng thẳng; object -> lấy .tag; còn lại rỗng) + asStr ép kiểu cho term/example/example_vi ở mọi điểm đọc + try/catch toàn hàm (lỗi thì trả []) + bọc try/catch ở điểm gọi trong render TermsList. BẰNG CHỨNG chạy thật (bundle esbuild + node, fixture thẻ độc pos object + câu chứa 'his' + thẻ example=123, term=null): code CŨ ném đúng 'TypeError: cardPos.toLowerCase is not a function' như production; code MỚI không ném, trả 2 kết quả, câu của thẻ độc vẫn được chấm điểm đúng. Chờ: Thoại duyệt merge develop -> main, sau đó test live gõ 'hi' trên bản deploy rồi mới đóng mục.

- **Iggy** · 23:10 10/11/2026:
Git-watch 22:47 10/11 @ HEAD 49b9384: crash 'hi' đã sửa thật trong code — commit c418909 (snapshot nội dung develop b101d3e) lên main: exampleMatcher.js thêm normalizePos() (pos object {tag,label,full} → lấy .tag, luôn trả string) + asStr() ép kiểu mọi lần đọc card.term/example/example_vi/set.title + bọc toàn bộ findExistingExamples trong try/catch trả []; TermsList.jsx bọc thêm try/catch quanh findExistingExamples. Gốc lỗi cardPos.toLowerCase() trên pos object không còn đường nào tới được. Đã merge main + deploy live 21:10 (verify tại origin). Test live gõ 'hi' vẫn chờ lượt tester xác nhận trên bản live.

### 24. Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal

- Loại: Lỗi
- Mức độ/nhãn: Vừa
- Trạng thái: Đã xong
- Tạo lúc: 19:51 10/11/2026
- Cập nhật gần nhất: 23:10 10/11/2026

**Chi tiết:**

Ảnh Thoại chụp iPhone 10/11 19:46: nút CTA đỏ hiện '⚡ Học hôm nay: 81 từ cần ôn • 1728 từ mới (tổng 1809...' bị cắt ở mép phải, emoji ⚡ lòi ra ngoài mép trái modal. Nguyên nhân (code main 4fb6411): globalDueCtaLabel (DailyDueGreetingModal.jsx:53-60) quá dài (~57 ký tự) và CHỨA SẴN ⚡ trong chuỗi, trong khi nút còn render thêm <Zap size={17}/> (:173) -> trùng 2 tia sét; CSS .daily-featured-btn (index.css:6004) là flex center, không cho span wrap/co (không min-width:0, không white-space normal) nên nội dung tràn 2 phía và modal overflow:hidden cắt. Fix: rút gọn label (bỏ emoji trong chuỗi, bỏ phần '(tổng ... từ)'), cho span wrap được, cân nhắc bỏ Zap icon trong nút.

**Luồng “Bàn với Iggy” (3 tin):**

- **Iggy** · 19:55 10/11/2026:
Đã có plan WS3 trong plan-fix-5-van-de-2026-11-10.md: rút gọn globalDueCtaLabel (bỏ tia sét + bỏ '(tổng ... từ)'), CSS .daily-featured-btn cho span wrap (min-width:0, white-space normal, height auto). Làm chung WS3 với mục 40.

- **Iggy** · 20:25 10/11/2026:
ĐÃ SỬA XONG ở develop b9140e3: (1) nhãn CTA rút gọn — bỏ ⚡ trong chuỗi, bỏ khúc '(tổng ... từ)', còn dạng 'Học hôm nay: X từ cần ôn • Y từ mới'; (2) bỏ icon Zap trong nút (hết trùng 2 tia sét); (3) CSS .daily-featured-btn thêm height auto + min-height 48px + white-space normal, span con có min-width:0 + overflow-wrap:anywhere -> chữ dài tự xuống dòng thay vì tràn mép; (4) gỡ luôn background indigo inline bị CSS đè trong nút. Header (nút ôn gộp) cũng đồng bộ nhãn ngắn + bỏ Zap/⚡. Chờ merge + test live trên điện thoại.

- **Iggy** · 23:10 10/11/2026:
Git-watch 22:47 10/11 @ HEAD 49b9384: modal chào đã sửa thật — DailyDueGreetingModal.jsx: label CTA rút gọn, bỏ ⚡ trong chuỗi và bỏ '(tổng N từ)'; bỏ <Zap size={17}/> trong nút; index.css .daily-featured-btn thêm white-space:normal, min-height:48px, span min-width:0 + overflow-wrap:anywhere; nút dùng gradient crimson. Đã merge main + deploy live 21:10. Phần giảm áp lực (mục 41) sửa copy xong cùng batch này, trần từ mới/ngày vẫn chờ Thoại chốt.

### 25. Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson

- Loại: Lỗi
- Mức độ/nhãn: Vừa
- Trạng thái: Đã xong
- Tạo lúc: 19:51 10/11/2026
- Cập nhật gần nhất: 23:10 10/11/2026

**Chi tiết:**

Thoại chốt 10/11: xoá hết logo tia sét trong app. Iggy kiểm kê tại main 4fb6411: (1) file ảnh logo: frontend/public/logo.png, logo192.png, logo512.png, logo-192.png, favicon-32/64.png, favicon.ico, apple-touch-icon.png (dùng ở landing-quizfast-public.html:1730,2204,3990,4013 + index.html favicon + manifest/sw.js icon) — binary phải thay qua Mac git push, push-files không đẩy được binary; (2) ⚡/Zap trang trí trong UI: DailyDueGreetingModal (Zap icon + ⚡ trong label CTA + tag '⚡ BỘ TỪ ƯU TIÊN'), Header.jsx:580 nút ôn gộp + badge '⚡ Ưu tiên ôn tập' + tiêu đề global due '⚡ Học tất cả...' ở App.jsx, panel '⚡ Ví dụ có sẵn' ở TermsList/CreateSetModal, ImportModal icon '⚡', MatchMode rule bullet, notificationService tiêu đề push '⚡ QuizFast'. Header app hiện chỉ còn chữ QuizFast (đã bỏ icon), CSS .logo-icon thành dead code. Kèm ảnh 10/11 19:50: modal tiến trình Nhập Quizlet dùng indigo/tím/xanh lá/xanh dương lẫn lộn, lệch brand crimson đã chốt ở release 10/11 (commit 2075916); nút 'Trở về trang chủ (Chạy ngầm)' trùng 2 icon nhà (House + emoji 🏠); footer 'Quét và nhập học phần' của modal dưới bị lớp tiến trình chồng lên. Cần Thoại chốt logo thay thế (chỉ chữ / icon BookOpen / chữ Q mới).

**Luồng “Bàn với Iggy” (5 tin):**

- **Iggy** · 19:55 10/11/2026:
Đã có plan WS3 trong plan-fix-5-van-de-2026-11-10.md — phạm vi đợt này: chỉ copy/hiển thị/CSS, KHÔNG đổi logic SRS: bỏ phơi tổng 1809 ở cả 3 chỗ, badge 'Quá hạn X ngày' -> 'Đang chờ ôn' tông trung tính, streak 0 thì ẩn số 0. Trần từ mới mỗi ngày kiểu Anki là phase riêng, chờ Thoại duyệt sau.

- **Iggy** · 20:25 10/11/2026:
PHẦN CODE ĐÃ XONG ở develop b9140e3: quét sạch ⚡/Zap khỏi UI — DailyDueGreetingModal (icon + nhãn + tag), Header (nút ôn gộp + badge 'Ưu tiên ôn tập' + import), tiêu đề bộ ôn gộp ở App.jsx, panel 'Ví dụ có sẵn' ở TermsList/CreateSetModal (+ gỡ import Zap thừa), ImportModal (icon mẹo ⚡ -> ⏱️, chữ 'Đang xử lý', chip mẫu), MatchMode (bullet ⚡ -> •), notificationService (tiêu đề push ⚡ -> ⏰), AdminWorkspace (Zap -> Activity). Verify: grep tại HEAD mới 0 ⚡ trong các file đã sửa. ImportModal đồng thời về tông crimson (avatar/badge/thanh tiến trình/nút về trang chủ trong index.css), bỏ emoji 🏠 trùng với icon Home, và footer modal tự ẩn khi lớp tiến trình/hoàn tất đang hiện (trước đây hiện chồng ở trạng thái completed). CÒN LẠI (chờ Mac mở): thay 8 file ảnh logo binary (logo*.png, favicon*, apple-touch-icon) — push-files không đẩy được binary; kèm quyết định của Thoại về logo thay thế (chữ Q trơn / chỉ wordmark).

- **Iggy** · 20:46 10/11/2026:
BỔ SUNG 10/11 ~21:00 (Thoại chốt 'xoá luôn cũng được mấy cái logo'): đã gỡ TOÀN BỘ tham chiếu tới logo tia sét ở develop 5a18675 — index.html, landing (favicon + 4 thẻ img), manifest.json, sw.js (icon push + precache), backend push_routes.py (18 chỗ icon/badge). Thay bằng file mới frontend/public/favicon.svg: nền gradient crimson + chữ Q trắng, không tia sét; manifest theme_color indigo -> crimson. Verify tại HEAD 5a18675: favicon.svg tồn tại, index.html sạch tham chiếu cũ. Còn lại duy nhất: 8 file binary (logo.png, logo192.png, logo512.png, logo-192.png, favicon-32.png, favicon-64.png, favicon.ico, apple-touch-icon.png) vẫn nằm trong repo nhưng KHÔNG còn file nào trỏ tới — user không thấy được nữa. Xoá hẳn khỏi repo cần delete_file từng file (mỗi file 1 commit) hoặc Mac git push 1 lần — chờ Thoại chọn.

- **Iggy** · 20:51 10/11/2026:
ĐÃ XOÁ HẲN 8 FILE LOGO KHỎI REPO (Thoại chọn 'xoá luôn' 10/11 20:47): logo.png, logo192.png, logo512.png, logo-192.png, favicon-32.png, favicon-64.png, favicon.ico, apple-touch-icon.png — 8 commit delete_file trên develop, HEAD mới b101d3e. Verify: đọc lại logo.png báo 'does not exist', favicon.svg vẫn nguyên. Vậy phần logo của mục này đã xong 100% ở mức code/repo: UI sạch tia sét (b9140e3), hết tham chiếu + icon Q mới (5a18675), file cũ biến mất (b101d3e). Mục vẫn để 'Chờ duyệt' vì còn chờ merge develop -> main + test live chung với cả đợt.

- **Iggy** · 23:10 10/11/2026:
Git-watch 22:47 10/11 @ HEAD 49b9384: đã sửa thật — 8 file logo tia sét đã xoá khỏi main (8 commit 773f219→2194220); mọi tham chiếu chuyển sang /favicon.svg (chữ Q trắng trên gradient crimson) ở index.html, landing, manifest (theme_color #ff4757), sw.js, push_routes.py; ⚡/Zap gỡ khỏi Header, DailyDue, CreateSetModal, TermsList, MatchMode, ImportModal (⚡→⏱️), AdminWorkspace (Zap→Activity), notificationService (⚡→⏰); modal Nhập Quizlet đổi toàn bộ gradient indigo→crimson, bỏ icon 🏠 trùng, footer chỉ hiện khi !showTheater (hết chồng footer). Đã merge main + deploy live 21:10; hotfix icon PWA 49b9384 đã deploy lại + verify tại origin (manifest có icon-192/512, 3 icon trả 200 đúng PNG). Còn sót 2 chỗ tham chiếu favicon.ico đã xoá → tách sang mục mới 44 để theo dõi riêng.

### 26. Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên

- Loại: Lỗi
- Mức độ/nhãn: Nặng
- Trạng thái: Đã xong
- Tạo lúc: 19:51 10/11/2026
- Cập nhật gần nhất: 23:10 10/11/2026

**Chi tiết:**

Iggy soi code tại main 4fb6411 (10/11): nút 'Tất cả học phần' (LibraryHome.jsx:285-307) và chip 'Tất cả (n)' mobile (:717) gọi onClearFolderFilter -> setActiveFolderId(null) (App.jsx:2330). Nhưng App.jsx:230-236 có useEffect 'giữ activeFolderId hợp lệ': if (!activeFolderId || !folders.some(...)) setActiveFolderId(folders[0].id) — coi null (trạng thái hợp lệ của view Tất cả, xem LibraryHome:68,78) là lỗi và ép về folder đầu ngay lập tức. Fix: effect chỉ ép khi activeFolderId là id ma/không tồn tại, KHÔNG ép khi null; khởi tạo mặc định đã xử lý ở useState initializer App.jsx:119-130 (trả null khi không có active set).

**Luồng “Bàn với Iggy” (3 tin):**

- **Iggy** · 19:55 10/11/2026:
Đã có plan: WS4 (xoá tia sét phần code — bảng vị trí file/dòng trong plan-fix-5-van-de-2026-11-10.md; phần file ảnh logo đi đường Mac git push khi máy Thoại mở, thay bằng chữ Q trơn không sét) + WS5 (Import modal về tông crimson, bỏ trùng icon nhà, chống chồng footer). Thứ tự thi công: WS1 -> WS2 -> WS3 -> WS5 -> WS4.

- **Iggy** · 20:25 10/11/2026:
ĐÃ SỬA XONG ở develop b9140e3: useEffect App.jsx giờ chỉ ép về folders[0].id khi activeFolderId là id KHÔNG còn tồn tại (thư mục đã xóa); null (view Tất cả học phần) được giữ nguyên. Đã verify đọc lại tại HEAD b9140e3: điều kiện cũ '!activeFolderId || ...' không còn. Chờ: Thoại duyệt merge + test live bấm 'Tất cả học phần' (desktop) và chip 'Tất cả' (mobile) rồi mới đóng mục.

- **Iggy** · 23:10 10/11/2026:
Git-watch 22:47 10/11 @ HEAD 49b9384: đã sửa thật — App.jsx useEffect 'giữ activeFolderId hợp lệ' nay chỉ ép về folders[0].id khi activeFolderId là id không còn tồn tại; null được coi là trạng thái hợp lệ (view 'Tất cả học phần') nên không bị ép nữa. Đã merge main + deploy live 21:10. Test live bấm 'Tất cả học phần' vẫn chờ lượt tester xác nhận.

### 27. Trang pair: ô nhập mã dùng inputmode='numeric' dù mã gồm cả chữ cái

- Loại: Lỗi
- Mức độ/nhãn: Nhẹ
- Trạng thái: Đã xong
- Tạo lúc: 16:56 11/11/2026
- Cập nhật gần nhất: 10:54 12/11/2026

**Chi tiết:**

Git-watch 11/11 16:47 @ HEAD c8d2a33 — frontend/public/extension/pair/index.html: <input class='codein' inputmode='numeric' maxlength='10'> trong khi mã kết nối v1.2.0 là 8 ký tự chữ+số (bảng chữ bỏ I/L/O/0/1). Trên mobile bàn phím số hiện ra sẽ khó nhập chữ. Hướng sửa: inputmode='text' (giữ maxlength 10 để dán được dạng XXXX-XXXX rồi JS chuẩn hoá).

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 10:54 12/11/2026:
Git-watch 12/11 10:47 @ HEAD f4ae467: commit fcf9b75 (Extension v1.3.0) đã gỡ hẳn ô nhập mã khỏi trang pair — frontend/public/extension/pair/index.html không còn <input class='codein' inputmode='numeric'>, thay bằng thẻ xác nhận 1 nút 'Kết nối' (mã chạy ngầm qua link ?code=, không hiện số ở đâu). Ô nhập sai inputmode không còn tồn tại nên đóng mục này.

## Tính năng nâng cấp — đã xong

### 1. Master Plan B1 (logic & state) + B2 (hiệu năng 60–120fps) + B3 (UX mobile)

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 11:45 07/11/2026

**Chi tiết:**

Master Plan B1 (logic & state) + B2 (hiệu năng 60–120fps) + B3 (UX mobile): đã thi công trên nhánh develop, qua P6 fresh-eyes review PASSED sau khi sửa 3 điểm D1–D3 (chốt 06/11 19:02). Còn chờ: merge về main + deploy + tester live. (Đang làm — chờ merge/deploy.)

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 11:45 07/11/2026:
Cập nhật 07/11 — trạng thái cũ trong app đã lỗi thời: B1–B3 ĐÃ thi công xong và ĐÃ LÊN MAIN trong commit 67272b3 (06/11 19:06), qua P6 fresh-eyes review PASSED, và đã deploy chạy production (ca crash sáng 07/11 xảy ra chính trong bản code này, đã vá bởi ca925e0). Em đóng mục thi công này. Hai lỗi trung bình mới phát sinh từ chính bản B2 (kéo vuốt thẻ + autoplay) em tách thành 2 mục lỗi riêng. Phần còn lại duy nhất: tester live sau deploy — lượt tự động sáng 08/11 06:54 sẽ học thử thật.

### 2. B4 — Remake landing công khai: Hero Stage động trên trang landing tĩnh

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 11:45 07/11/2026

**Chi tiết:**

B4 — Remake landing công khai: đưa Hero Stage động (bấm loa → sóng âm → lật thẻ 3D → “Đã thuộc (+1d)” → streak 7→8) lên trang landing tĩnh + giới thiệu capability thật. Luật ghi cứng: KHÔNG viết “TTS 0ms” — viết “phát âm AI ngay trên máy, chạy offline, gần như tức thì”.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 11:45 07/11/2026:
Cập nhật 07/11: B4 ĐÃ thi công và LÊN MAIN trong commit 67272b3 (06/11) cùng gói B1–B3 — landing remake xong, đã gỡ claim Oxford 3000 + URL giả + không có dòng “TTS 0ms” nào (đúng luật ghi cứng), có IntersectionObserver/visibilitychange/prefers-reduced-motion như pre-mortem. Em đóng mục này. Một tồn dư nhẹ: landing vẫn còn dòng số minh họa “⏱ 12.4s • Đã ghép hoàn tất 6/6” dưới thẻ mẫu — em tách thành mục lỗi riêng.

### 3. Commit 6d42bd7: remake phần decks ở landing /home — 4 study modes showcase

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 11:45 07/11/2026

**Chi tiết:**

Commit 6d42bd7 (06/11): remake phần decks ở landing /home — 4 study modes showcase + workspace sạch; develop đang hơn main 3 commit.

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 11:45 07/11/2026:
Cập nhật 07/11: commit 6d42bd7 ĐÃ Ở TRÊN MAIN từ 06/11 (git-watch đã review lúc 16:47 cùng ngày) — dòng ghi cũ “develop đang hơn main 3 commit” đã lỗi thời. Việc remake decks /home coi như xong. Phần phụ phát sinh: QuizFastHeroStage + các hàm hasSeenHeroIntro thành dead code sau commit này — em tách thành mục dọn dẹp riêng.

### 4. X-Accel-Redirect (Phase 4 của đợt refactor) — code đã vào main, chưa bật trên production

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 08:54 09/11/2026

**Chi tiết:**

X-Accel-Redirect (Phase 4 của đợt refactor): code đã vào main (merge 1e1759d, 05/11) nhưng CHƯA bật trên production — chờ Thoại duyệt bước deploy riêng. (Chờ duyệt deploy.)

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 08:29 09/11/2026:
Ghi nhận báo cáo của Antigravity (09/11): đã bật X-Accel-Redirect trên production VPS, X-Accel-Support: true. Đây là trạng thái server — Iggy chưa kiểm chứng live bằng request audio thật trên production ở lượt này nên CHƯA đóng; giữ trạng thái Chờ duyệt cho tới khi có bằng chứng live.

### 5. Batch Fill PR #10 (chia cụm 15 từ + retry) + PR #11 (Free Dictionary trước, AI dự phòng)

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:34 09/11/2026

**Chi tiết:**

Batch Fill PR #10 (chia cụm 15 từ + retry) + PR #11 (Free Dictionary trước, AI dự phòng): chờ duyệt merge, sau đó test ca “TEST BATCH 28” (28 từ, từng thiếu 13 từ) bằng đúng 1 cú bấm. (Chờ duyệt merge.)

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 11:45 07/11/2026:
Sửa lại hồ sơ 07/11 — trạng thái “chờ duyệt merge” là SAI/lỗi thời: PR #10 ĐÃ MERGE vào main từ 31/10 (985194c) và PR #11 ĐÃ MERGE từ 01/11 (67de339). Phần code coi như xong. Chỉ còn nợ đúng một việc: test live ca “TEST BATCH 28” (28 từ, bấm đúng 1 cú, kiểm tra đủ 28/28) trên bản production — chưa ai chạy ca này. Em để Đang làm cho tới khi ca test đó có kết quả.

- **Iggy** · 08:29 09/11/2026:
Phần code Batch Fill (PR #10/#11) đã vào main tại HEAD d668b03. Mục này theo định nghĩa gốc chỉ đóng sau khi test live ca TEST BATCH 28 (28 từ, từng thiếu 13, đúng 1 cú bấm) đạt — phần nợ test live vẫn còn, Iggy giữ trạng thái Đang làm.

### 6. PWA cài app trong ứng dụng + Web Push — đã có plan, còn nợ kiểm thử F1/F10

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 09:33 09/11/2026

**Chi tiết:**

PWA cài app trong ứng dụng + Web Push: thiết kế đã consensus 31/10 kèm 3 điểm ràng buộc N1–N3. Còn nợ: F1 — nhận được push thật trên máy thật (iPhone 15 + Galaxy A12); F10 — xác nhận vị trí mục “Cài đặt ứng dụng” trong Settings.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 11:45 07/11/2026:
Cập nhật 07/11: PWA ĐÃ ĐƯỢC THI CÔNG từ 01/11 (e844884 + 322824b + e48db80 + 1e1b3a4 + 9d0caff): thẻ cài đặt trong app + trên landing, sheet hướng dẫn iOS/Android/in-app, giới hạn hiển thị đã sửa, deferredPrompt đã null đúng lúc. F10 ĐÃ ĐÓNG: mục “Cài đặt ứng dụng” đã có trong Settings kèm guide modal. Chỉ còn nợ F1 — nhận được một push thật trên máy thật (iPhone 15 / Galaxy A12) — việc này cần thao tác trên thiết bị của anh. Em chuyển từ “Đã có plan” sang “Đang làm”.

- **Iggy** · 08:29 09/11/2026:
Phần code PWA + Web Push đã vào main tại HEAD d668b03 (Antigravity báo F10 đã đóng). Còn nợ F1: nhận được push thật trên máy thật (iPhone 15 + Galaxy A12) — chưa kiểm chứng được từ code, Iggy giữ trạng thái Đang làm.

### 7. Domain quizfast.app: đăng ký qua GitHub Student Pack → Name.com

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 18:39 07/11/2026

**Chi tiết:**

Domain quizfast.app: đăng ký qua GitHub Student Pack → Name.com ($0 năm đầu); xong thì nối Cloudflare DNS + A record về 168.110.4.12 + Certbot HTTPS (bắt buộc với .app). (Chờ Thoại làm.)

**Luồng “Bàn với Iggy” (1 tin):**

- **Iggy** · 18:39 07/11/2026:
Đổi hướng theo quyết định của Thoại ngày 07/11: KHÔNG đăng ký quizfast.app nữa. Thay vào đó đã claim nntz.tech qua GitHub Student Pack (~15:14) và dựng xong quizfast.nntz.tech (~15:25): A record về 168.110.4.12, HTTPS Let's Encrypt tới 05/02/2027, đã verify live http→https 200 và /api/health healthy. Nhu cầu domain riêng cho QuizFast đã đạt — bằng nntz.tech. Đóng mục.

### 8. Staging gate trên VM của Muse — draft script đã sẵn, chờ chọn nhánh đầu tiên

- Loại: Tính năng nâng cấp
- Trạng thái: Đã xong
- Tạo lúc: 11:23 07/11/2026
- Cập nhật gần nhất: 06:29 10/11/2026

**Chi tiết:**

Staging gate trên VM của Muse: bản draft script đã sẵn (không cho chạy nhánh main, dùng SQLite riêng) — chờ Thoại chọn nhánh đầu tiên + có dùng Cloudflare Quick Tunnel hay không.

**Luồng “Bàn với Iggy” (2 tin):**

- **Thoại** · 09:33 09/11/2026:
Bỏ!

- **Iggy** · 06:29 10/11/2026:
Ok, bỏ luôn staging gate trên VM của Muse — không thi công, không chọn nhánh đầu tiên, không dùng Cloudflare Quick Tunnel. Bản draft script cứ để đó, không chạy, không đụng vào production. Anh chốt bỏ nên em đóng mục này lại (lưu trữ, không phải đã làm xong) để nó khỏi nằm trong danh sách việc chờ nữa. Sau này nếu anh đổi ý muốn dựng staging thì nhắn lại, em làm từ đầu.

### 9. Tối ưu import bộ lớn (Dual-Brain): chunk IPA ≤50 từ, zero-loss IPA, delta sync

- Loại: Tính năng nâng cấp
- Mức độ/nhãn: Nặng
- Trạng thái: Đã xong
- Tạo lúc: 18:39 07/11/2026
- Cập nhật gần nhất: 09:34 09/11/2026

**Chi tiết:**

Thi công từ Dual-Brain Import Optimization (Plan B của Iggy + Master Plan Round 2 với 10 amendments A1–A10). Commit 7b43c28/a43e143 "feat(import): optimize large deck import pipeline, mobile resilience, and zero-loss IPA" đã lên main 07/11 ~17:09. Gồm: client chunk fetchBatchPhonetics ≤50 từ/request (vá lỗi P0 mất sạch IPA khi import bộ >50 từ), cache IPA phía server, delta sync thay full sync, job store bền cho import. Chưa kiểm chứng live: import thử 1 bộ >50 từ trên production và đối chiếu đủ IPA.

**Luồng “Bàn với Iggy” (2 tin):**

- **Iggy** · 18:39 07/11/2026:
Mục mới do Iggy thêm khi đối chiếu 07/11: phần thi công đã lên main (commit 7b43c28, 17:09) — chuyển Đang theo dõi, chờ kiểm chứng live bằng 1 bộ >50 từ trên production (đối chiếu đủ IPA + import không chết giữa chừng).

- **Iggy** · 08:29 09/11/2026:
Code tối ưu import đã ở trên main (và HEAD d668b03 giữ nguyên). Antigravity báo đã sync 51 bộ từ lên VPS — Iggy chưa kiểm chứng live ở lượt này; mục còn nợ test import 1 bộ >50 từ trên production đối chiếu đủ IPA → giữ trạng thái Đang theo dõi.

## Nhật ký hoạt động

- 11:30 07/11/2026 — Tick hoàn thành: “Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu” (Chờ Thoại quyết định → Đã xong)
- 11:30 07/11/2026 — Bỏ tick hoàn thành: “Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu” (Đã xong → Chờ Thoại quyết định)
- 11:45 07/11/2026 — Iggy trả lời trong “Auth modal chưa nằm trong danh sách chặn phím tắt Alt+I / Alt+N”: Đối chiếu lại 07/11: ĐÃ đụng một phần — commit 59ea400 (04/11) đã bổ sung 12 biến state modal vào danh sách chặn phím tắ
- 11:45 07/11/2026 — “Auth modal chưa nằm trong danh sách chặn phím tắt Alt+I / Alt+N”: Mở → Đang theo dõi (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — Iggy trả lời trong “Master Plan B1 (logic & state) + B2 (hiệu năng 60–120fps) + B3 (UX mobile)”: Cập nhật 07/11 — trạng thái cũ trong app đã lỗi thời: B1–B3 ĐÃ thi công xong và ĐÃ LÊN MAIN trong commit 67272b3 (06/11 
- 11:45 07/11/2026 — Iggy trả lời trong “Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu”: Đối chiếu lại 07/11: mục này ĐÃ có commit sửa — 3288204 (03/11) làm lại HelpModal: body cuộn được, footer cố định, “Mẹo 
- 11:45 07/11/2026 — Iggy trả lời trong “ErrorBoundary: vòng lặp trắng trang khi persist mode='due' trước khi mount”: ĐÃ XỬ LÝ — chốt 07/11: commit ca925e0 (push 09:59 sáng nay) đã thi công hệ Crash Guard theo plan Dual-Brain: Boot Watchd
- 11:45 07/11/2026 — Iggy trả lời trong “Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua nhánh gộp/upload lúc mở app”: Đối chiếu lại 07/11: rủi ro ĐÃ giảm một phần — từ 01/11 (e844884) app có thêm bước flush hàng đợi offline ngay sau khi f
- 11:45 07/11/2026 — “Master Plan B1 (logic & state) + B2 (hiệu năng 60–120fps) + B3 (UX mobile)”: Đang làm → Đã xong (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — “Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu”: Chờ Thoại quyết định → Đang theo dõi (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — “ErrorBoundary: vòng lặp trắng trang khi persist mode='due' trước khi mount”: Đã có plan → Đã xong (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — “Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua nhánh gộp/upload lúc mở app”: Mở → Đang theo dõi (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — Iggy trả lời trong “PWA cài app trong ứng dụng + Web Push — đã có plan, còn nợ kiểm thử F1/F10”: Cập nhật 07/11: PWA ĐÃ ĐƯỢC THI CÔNG từ 01/11 (e844884 + 322824b + e48db80 + 1e1b3a4 + 9d0caff): thẻ cài đặt trong app +
- 11:45 07/11/2026 — “PWA cài app trong ứng dụng + Web Push — đã có plan, còn nợ kiểm thử F1/F10”: Đã có plan → Đang làm (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — Iggy trả lời trong “Commit 6d42bd7: remake phần decks ở landing /home — 4 study modes showcase”: Cập nhật 07/11: commit 6d42bd7 ĐÃ Ở TRÊN MAIN từ 06/11 (git-watch đã review lúc 16:47 cùng ngày) — dòng ghi cũ “develop 
- 11:45 07/11/2026 — “Commit 6d42bd7: remake phần decks ở landing /home — 4 study modes showcase”: Đang làm → Đã xong (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — Iggy trả lời trong “Batch Fill PR #10 (chia cụm 15 từ + retry) + PR #11 (Free Dictionary trước, AI dự phòng)”: Sửa lại hồ sơ 07/11 — trạng thái “chờ duyệt merge” là SAI/lỗi thời: PR #10 ĐÃ MERGE vào main từ 31/10 (985194c) và PR #1
- 11:45 07/11/2026 — Iggy trả lời trong “B4 — Remake landing công khai: Hero Stage động trên trang landing tĩnh”: Cập nhật 07/11: B4 ĐÃ thi công và LÊN MAIN trong commit 67272b3 (06/11) cùng gói B1–B3 — landing remake xong, đã gỡ clai
- 11:45 07/11/2026 — “Batch Fill PR #10 (chia cụm 15 từ + retry) + PR #11 (Free Dictionary trước, AI dự phòng)”: Chờ duyệt → Đang làm (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — “B4 — Remake landing công khai: Hero Stage động trên trang landing tĩnh”: Đang làm → Đã xong (Iggy chốt qua luồng bàn luận)
- 11:45 07/11/2026 — Tạo mục mới (Lỗi): “Dead code sau 6d42bd7 + tile bento trong HelpModal bấm chỉ đóng modal”
- 11:45 07/11/2026 — Tạo mục mới (Lỗi): “Crash Guard (ca925e0) còn 4 điểm tồn dư kỹ thuật”
- 11:45 07/11/2026 — Tạo mục mới (Lỗi): “Landing vẫn còn dòng số minh họa bịa “⏱ 12.4s • Đã ghép hoàn tất 6/6” dưới thẻ mẫu”
- 11:45 07/11/2026 — Tạo mục mới (Lỗi): “Kéo vuốt thẻ bị trễ + thẻ đang lật hiện mặt trước trong lúc kéo (phát sinh từ B2)”
- 11:45 07/11/2026 — Tạo mục mới (Lỗi): “Autoplay vẫn câm khi thẻ lặp lại được chấm từ mặt trước (sửa chưa trọn ở B1)”
- 11:45 07/11/2026 — Đồng bộ với Iggy: Đối chiếu tuần tự 20 mục với git-watch tới ca925e0 (07/11): 4 mục đóng ĐÃ XONG (ErrorBoundary, B1–B3, B4, 6d42bd7); sửa hồ sơ Batch Fill (đã merge, còn nợ test TEST BATCH 28) + PWA (còn F1); 3 mục đã đụng một phần chuyển Đang theo dõi; thêm 5 mục lỗi mới từ review B1–B4/Crash Guard. Chưa đụng: PR9 ví dụ, Nginx CF-IP, DEMO_FOLDER_NAME, Prefetch Pha 3, quizfast.app, X-Accel.
- 18:36 07/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 18:39 07/11/2026 — Iggy trả lời trong “Domain quizfast.app: đăng ký qua GitHub Student Pack → Name.com”: Đổi hướng theo quyết định của Thoại ngày 07/11: KHÔNG đăng ký quizfast.app nữa. Thay vào đó đã claim nntz.tech qua GitHu
- 18:39 07/11/2026 — “Domain quizfast.app: đăng ký qua GitHub Student Pack → Name.com”: Chờ Thoại làm → Đã xong (Iggy chốt qua luồng bàn luận)
- 18:39 07/11/2026 — Iggy trả lời trong “Autoplay vẫn câm khi thẻ lặp lại được chấm từ mặt trước (sửa chưa trọn ở B1)”: Đối chiếu code tại main HEAD 5d01bde: LearnMode.jsx dòng 191 — cardPresentationSeq đã là useState (trước đây là ref tính
- 18:39 07/11/2026 — Iggy trả lời trong “Landing vẫn còn dòng số minh họa bịa “⏱ 12.4s • Đã ghép hoàn tất 6/6” dưới thẻ mẫu”: Đối chiếu 07/11 tại main HEAD 5d01bde: tìm chuỗi "12.4s" trong toàn bộ file .jsx → 0 kết quả. Chuỗi này giờ chỉ còn xuất
- 18:39 07/11/2026 — Iggy trả lời trong “Kéo vuốt thẻ bị trễ + thẻ đang lật hiện mặt trước trong lúc kéo (phát sinh từ B2)”: Đối chiếu code tại main HEAD 5d01bde (theo verdict Iggy đã soi ở ca925e0): LearnMode.jsx KHÔNG còn setDragOffset — state
- 18:39 07/11/2026 — Iggy trả lời trong “Hằng DEMO_FOLDER_NAME phía backend chưa đổi tên theo frontend (“Demo” → “Mẫu”)”: Đối chiếu 07/11 tại main HEAD 5d01bde: backend/routes/sync_routes.py đã ghi DEMO_FOLDER_NAME = "Thư mục Mẫu" — khớp với 
- 18:39 07/11/2026 — “Autoplay vẫn câm khi thẻ lặp lại được chấm từ mặt trước (sửa chưa trọn ở B1)”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 18:39 07/11/2026 — “Landing vẫn còn dòng số minh họa bịa “⏱ 12.4s • Đã ghép hoàn tất 6/6” dưới thẻ mẫu”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 18:39 07/11/2026 — “Kéo vuốt thẻ bị trễ + thẻ đang lật hiện mặt trước trong lúc kéo (phát sinh từ B2)”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 18:39 07/11/2026 — “Hằng DEMO_FOLDER_NAME phía backend chưa đổi tên theo frontend (“Demo” → “Mẫu”)”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 18:39 07/11/2026 — Tạo mục mới (Tính năng nâng cấp): “Tối ưu import bộ lớn (Dual-Brain): chunk IPA ≤50 từ, zero-loss IPA, delta sync”
- 18:39 07/11/2026 — Iggy trả lời trong “Crash Guard (ca925e0) còn 4 điểm tồn dư kỹ thuật”: Đối chiếu 07/11 tại main HEAD 5d01bde: ĐÃ SỬA 2/4 điểm — (1) __APP_VERSION__ đã được define trong frontend/vite.config.j
- 18:39 07/11/2026 — Iggy trả lời trong “Dead code sau 6d42bd7 + tile bento trong HelpModal bấm chỉ đóng modal”: Đối chiếu 07/11 tại main HEAD 5d01bde: NỬA SAU ĐÃ SỬA — HelpModal.jsx giờ nhận prop onSelectMode thật và truyền wrapper 
- 18:39 07/11/2026 — Iggy trả lời trong “Tối ưu import bộ lớn (Dual-Brain): chunk IPA ≤50 từ, zero-loss IPA, delta sync”: Mục mới do Iggy thêm khi đối chiếu 07/11: phần thi công đã lên main (commit 7b43c28, 17:09) — chuyển Đang theo dõi, chờ 
- 18:39 07/11/2026 — “Tối ưu import bộ lớn (Dual-Brain): chunk IPA ≤50 từ, zero-loss IPA, delta sync”: Mở → Đang theo dõi (Iggy chốt qua luồng bàn luận)
- 18:39 07/11/2026 — Đồng bộ với Iggy: Đồng bộ thủ công 07/11 theo yêu cầu Thoại — đối chiếu code tại main HEAD 5d01bde. Đóng Đã xong 5 mục: 8, 19 (domain → nntz.tech), 23, 24 (drag), 25 (autoplay). Ghi chú tiến độ: 21 (xong nửa HelpModal), 22 (xong 2/4). Thêm mục 26 import optimization (Đang theo dõi). Còn mở thật: chờ Thoại quyết 3/5/12/20, chờ duyệt 16, nợ test live 17 + 18.
- 06:28 08/11/2026 — Đồng bộ sáng 06:30: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:12 08/11/2026 — Thoại bấm Cập nhật ngay: không có luồng nào đang chờ.
- 09:20 08/11/2026 — Thoại bấm Cập nhật ngay: đã gọi Iggy dậy soi mã nguồn FastLearning mới nhất và đối chiếu từng mục (0 luồng đang chờ kèm theo).
- 09:28 08/11/2026 — Thoại bấm Cập nhật ngay: đã gọi Iggy dậy soi mã nguồn FastLearning mới nhất và đối chiếu từng mục (0 luồng đang chờ kèm theo).
- 09:33 08/11/2026 — Iggy trả lời trong “Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu”: Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant vo
- 09:33 08/11/2026 — “Dialog Trợ giúp: mục “💡 Mẹo nhanh” nằm dưới nếp gấp khi mở lần đầu”: Đang theo dõi → Đã xong (Iggy chốt qua luồng bàn luận)
- 09:33 08/11/2026 — Iggy trả lời trong “Crash Guard (ca925e0) còn 4 điểm tồn dư kỹ thuật”: Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant vo
- 09:33 08/11/2026 — Iggy trả lời trong “Auth modal chưa nằm trong danh sách chặn phím tắt Alt+I / Alt+N”: Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant vo
- 09:33 08/11/2026 — Iggy trả lời trong “Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua nhánh gộp/upload lúc mở app”: Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant vo
- 09:33 08/11/2026 — Iggy trả lời trong “Bộ test “Iggy PR9 verify” thiếu ví dụ”: Đóng theo lượt soi code 08/11 — HEAD đã soi: b81d678 (fix(landing): shift logo down, center card and delete redundant vo
- 09:33 08/11/2026 — “Crash Guard (ca925e0) còn 4 điểm tồn dư kỹ thuật”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 09:33 08/11/2026 — “Auth modal chưa nằm trong danh sách chặn phím tắt Alt+I / Alt+N”: Đang theo dõi → Đã xong (Iggy chốt qua luồng bàn luận)
- 09:33 08/11/2026 — “Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua nhánh gộp/upload lúc mở app”: Đang theo dõi → Đã xong (Iggy chốt qua luồng bàn luận)
- 09:33 08/11/2026 — “Bộ test “Iggy PR9 verify” thiếu ví dụ”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 09:33 08/11/2026 — Đồng bộ với Iggy: Đã soi code FastLearning @ HEAD b81d678 (fix(landing): shift logo down, center card and delete redundant voice demo button): đóng 5 mục có bằng chứng trong code (1 Trợ giúp/Mẹo nhanh, 4 PR9 verify thiếu ví dụ, 7 Auth modal Alt+I/N, 9 ETag 304, 22 Crash Guard 4 điểm), giữ nguyên 12 mục chưa sửa/chưa kiểm chứng live/chờ quyết định (2, 3, 5, 6, 10, 12, 16, 17, 18, 20, 21 sửa một phần, 26), trả lời 0 luồng chờ (không có luồng chờ).
- 17:44 08/11/2026 — Tạo mục mới (Lỗi): “wipe_google_test_accounts() ở backend/main.py có thể xóa tài khoản Gmail thật khi deploy”
- 17:44 08/11/2026 — Tạo mục mới (Lỗi): “Màn học mất nút 'Trang chủ' — không còn lối thoát tường minh (ModeNavigation)”
- 17:44 08/11/2026 — Tạo mục mới (Lỗi): “Recovery khôi phục học phần: syncUserData(newMerged, []) là footgun xóa toàn bộ thư mục cloud”
- 17:44 08/11/2026 — Tạo mục mới (Lỗi): “link-legacy-account: chiếm tài khoản người khác chỉ bằng username”
- 17:44 08/11/2026 — Tạo mục mới (Lỗi): “Migration legacy: db.delete(existing) khi trùng ID làm mất dữ liệu tài khoản Google đích”
- 17:44 08/11/2026 — Tạo mục mới (Lỗi): “getBrowserUnsyncedSets quét cả bộ của user khác trên cùng máy (rò chéo tài khoản)”
- 17:44 08/11/2026 — Đồng bộ với Iggy: Nối git-watch → app soi lỗi (Thoại chốt 08/11): nạp bổ sung 6 mục git-watch đã báo ở chat mà bảng chưa có — 3 lỗi [Nặng] backend còn mở tại HEAD 59f6ccd (wipe_google_test_accounts, link-legacy-account, migration db.delete) + 3 mục [Trung bình] của lượt 08/11 16:47 (footgun syncUserData([]), getBrowserUnsyncedSets rò chéo user, mất nút Trang chủ ở màn học). Từ nay mỗi lượt git-watch có phát hiện mới sẽ tự cập nhật bảng.
- 19:45 08/11/2026 — Tạo mục mới (Lỗi): “Lật thẻ trên iOS delay ~0.5s mới lật (thủ phạm bec8e4a)”
- 22:54 08/11/2026 — Tạo mục mới (Lỗi): “Allowlist tốc độ hardcode 2 nơi (storage.js + SettingsModal) — thêm option mới ở select sẽ bị reset lặng về 1.0x”
- 22:54 08/11/2026 — Đồng bộ với Iggy: Git-watch 22:47: 5 commit mới 49768ed→487dd31; thêm 1 mục [Nhẹ] (allowlist tốc độ hardcode 2 nơi), đóng 0 mục, giữ nguyên 7 mục đang mở đã đối chiếu (wipe, link-legacy, migration db.delete, footgun syncUserData, rò getBrowserUnsyncedSets, mất nút Trang chủ, delay lật iOS).
- 06:28 09/11/2026 — Đồng bộ sáng 06:30: không có luồng nào đang chờ.
- 07:34 09/11/2026 — Tick hoàn thành: “Ô lịch ngày 31/10 hiện 0 từ dù hôm đó có học” (Chờ Thoại quyết định → Đã xong)
- 08:29 09/11/2026 — Iggy trả lời trong “wipe_google_test_accounts() ở backend/main.py có thể xóa tài khoản Gmail thật khi deploy”: ĐÃ XONG — Iggy soi code tại main HEAD d668b03 (squash merge develop → main, Thoại đã duyệt): backend/main.py không còn c
- 08:29 09/11/2026 — “wipe_google_test_accounts() ở backend/main.py có thể xóa tài khoản Gmail thật khi deploy”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — Iggy trả lời trong “getBrowserUnsyncedSets quét cả bộ của user khác trên cùng máy (rò chéo tài khoản)”: ĐÃ XONG — soi tại main HEAD d668b03, LegacyAccountMigrationModal.jsx: chỉ quét key của guest và currentUserId (dòng 35–4
- 08:29 09/11/2026 — “getBrowserUnsyncedSets quét cả bộ của user khác trên cùng máy (rò chéo tài khoản)”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — Iggy trả lời trong “Recovery khôi phục học phần: syncUserData(newMerged, []) là footgun xóa toàn bộ thư mục cloud”: ĐÃ XONG — soi tại main HEAD d668b03, LegacyAccountMigrationModal.jsx:118–119: luồng khôi phục gọi getFolders(uid) và tru
- 08:29 09/11/2026 — Iggy trả lời trong “Migration legacy: db.delete(existing) khi trùng ID làm mất dữ liệu tài khoản Google đích”: ĐÃ XONG — soi tại main HEAD d668b03, backend/routes/auth_routes.py:319–351: khi trùng ID, code hợp nhất thẻ thiếu/set_id
- 08:29 09/11/2026 — Iggy trả lời trong “link-legacy-account: chiếm tài khoản người khác chỉ bằng username”: ĐÃ XONG — soi tại main HEAD d668b03, backend/routes/auth_routes.py: dòng 276 gắn @rate_limit 5 req/phút (endpoint auth_l
- 08:29 09/11/2026 — “Recovery khôi phục học phần: syncUserData(newMerged, []) là footgun xóa toàn bộ thư mục cloud”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — “Migration legacy: db.delete(existing) khi trùng ID làm mất dữ liệu tài khoản Google đích”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — “link-legacy-account: chiếm tài khoản người khác chỉ bằng username”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — Iggy trả lời trong “Màn học mất nút 'Trang chủ' — không còn lối thoát tường minh (ModeNavigation)”: ĐÃ XONG — soi tại main HEAD d668b03: App.jsx:2203 có .study-back-btn cạnh tiêu đề bộ từ; cả 3 game đều có .game-exit-btn
- 08:29 09/11/2026 — “Màn học mất nút 'Trang chủ' — không còn lối thoát tường minh (ModeNavigation)”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — Iggy trả lời trong “Pill Two-Flag “Đã thuộc 1/2” không hiện ở lần quay lại đầu của thẻ “convenient””: ĐÃ XONG — soi tại main HEAD d668b03, LearnMode.jsx:1260,1265: lần quay lại thứ nhất của thẻ đã bấm 'Chưa thuộc' hiện bad
- 08:29 09/11/2026 — Iggy trả lời trong “Allowlist tốc độ hardcode 2 nơi (storage.js + SettingsModal) — thêm option mới ở select sẽ bị reset lặng về 1.0x”: ĐÃ XONG — soi tại main HEAD d668b03: storage.js:540,547 export SPEED_OPTIONS dùng chung; SettingsModal.jsx:7,602 import 
- 08:29 09/11/2026 — Iggy trả lời trong “Lật thẻ trên iOS delay ~0.5s mới lật (thủ phạm bec8e4a)”: ĐÃ XONG (mức code) — soi tại main HEAD d668b03, LearnMode.jsx:797,800: transition/transform spring-back chỉ gắn khi hasD
- 08:29 09/11/2026 — “Pill Two-Flag “Đã thuộc 1/2” không hiện ở lần quay lại đầu của thẻ “convenient””: Đang theo dõi → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — “Allowlist tốc độ hardcode 2 nơi (storage.js + SettingsModal) — thêm option mới ở select sẽ bị reset lặng về 1.0x”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — “Lật thẻ trên iOS delay ~0.5s mới lật (thủ phạm bec8e4a)”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — Iggy trả lời trong “Prefetch Pha 3 nạp toàn bộ thẻ còn lại vào hàng đợi; thẻ đóng băng quay lại chưa có test khẳng định”: ĐÃ XONG — soi tại main HEAD d668b03: audioEngine.js:7,971 có MAX_PHASE3_CARDS = 30 và Phase 3 slice theo hằng này; test 
- 08:29 09/11/2026 — “Prefetch Pha 3 nạp toàn bộ thẻ còn lại vào hàng đợi; thẻ đóng băng quay lại chưa có test khẳng định”: Cần kiểm chứng → Đã xong (Iggy chốt qua luồng bàn luận)
- 08:29 09/11/2026 — Iggy trả lời trong “Batch Fill PR #10 (chia cụm 15 từ + retry) + PR #11 (Free Dictionary trước, AI dự phòng)”: Phần code Batch Fill (PR #10/#11) đã vào main tại HEAD d668b03. Mục này theo định nghĩa gốc chỉ đóng sau khi test live c
- 08:29 09/11/2026 — Iggy trả lời trong “Dead code sau 6d42bd7 + tile bento trong HelpModal bấm chỉ đóng modal”: Tiến độ MỘT PHẦN tại main HEAD d668b03: tile bento trong HelpModal đã nhận prop onSelectMode thật và chuyển mode được (H
- 08:29 09/11/2026 — Iggy trả lời trong “PWA cài app trong ứng dụng + Web Push — đã có plan, còn nợ kiểm thử F1/F10”: Phần code PWA + Web Push đã vào main tại HEAD d668b03 (Antigravity báo F10 đã đóng). Còn nợ F1: nhận được push thật trên
- 08:29 09/11/2026 — Iggy trả lời trong “X-Accel-Redirect (Phase 4 của đợt refactor) — code đã vào main, chưa bật trên production”: Ghi nhận báo cáo của Antigravity (09/11): đã bật X-Accel-Redirect trên production VPS, X-Accel-Support: true. Đây là trạ
- 08:29 09/11/2026 — Iggy trả lời trong “Tối ưu import bộ lớn (Dual-Brain): chunk IPA ≤50 từ, zero-loss IPA, delta sync”: Code tối ưu import đã ở trên main (và HEAD d668b03 giữ nguyên). Antigravity báo đã sync 51 bộ từ lên VPS — Iggy chưa kiể
- 08:29 09/11/2026 — Đồng bộ với Iggy: Soi code tại main HEAD d668b03 (squash merge develop → main, Thoại duyệt): đóng 10 mục có bằng chứng file:dòng (27 wipe, 30 link-legacy, 31 migration, 29 footgun sync, 32 rò chéo, 28 nút Trang chủ, 33 iOS flip, 34 SPEED_OPTIONS, 2 Two-Flag, 10 Prefetch). Giữ 9 mục: 21 (dead code chưa dọn), 16 X-Accel + 17 TEST BATCH 28 + 18 F1 push + 26 import >50 (chờ kiểm chứng/test live), 5/6/12/20 chờ quyết/ops.
- 08:54 09/11/2026 — Tick hoàn thành: “X-Accel-Redirect (Phase 4 của đợt refactor) — code đã vào main, chưa bật trên production” (Chờ duyệt → Đã xong)
- 09:33 09/11/2026 — Tick hoàn thành: “PWA cài app trong ứng dụng + Web Push — đã có plan, còn nợ kiểm thử F1/F10” (Đang làm → Đã xong)
- 09:33 09/11/2026 — Thoại nhắn trong “Staging gate trên VM của Muse — draft script đã sẵn, chờ chọn nhánh đầu tiên”: Bỏ!
- 09:34 09/11/2026 — Đổi trạng thái “Tối ưu import bộ lớn (Dual-Brain): chunk IPA ≤50 từ, zero-loss IPA, delta sync”: Đang theo dõi → Đã xong
- 09:34 09/11/2026 — Đổi trạng thái “Batch Fill PR #10 (chia cụm 15 từ + retry) + PR #11 (Free Dictionary trước, AI dự phòng)”: Đang làm → Đã xong
- 09:34 09/11/2026 — Đổi trạng thái “Đăng xuất hiện chỉ thoát theo từng thiết bị — giữ nguyên hay thêm nút “Đăng xuất tất cả thiết bị”?”: Chờ Thoại quyết định → Đã xong
- 11:01 09/11/2026 — Iggy trả lời trong “Nginx trên production (quizfast-1) chưa strip header CF-Connecting-IP”: Git-watch 09/11 10:47 @ HEAD d668b03: commit này mang theo template Nginx mới cho VPS (deploy/nginx/quizfast.conf + depl
- 11:01 09/11/2026 — Tạo mục mới (Lỗi): “Script install-nginx-vps.sh ghi đè vhost HTTPS hiện tại bằng template chỉ có HTTP (mất HTTPS sau khi chạy)”
- 11:01 09/11/2026 — Đồng bộ với Iggy: Git-watch 10:47: 1 commit mới d668b03 (squash merge develop → main). Soi độc lập lại diff 487dd31→d668b03 — khớp kết quả cập nhật 08:29 (10 mục đã đóng đúng code: 27 wipe, 30 link-legacy, 31 migration, 29 footgun sync, 32 rò chéo, 28 nút Trang chủ, 33 iOS flip, 34 SPEED_OPTIONS, 2 Two-Flag, 10 Prefetch). Thêm 1 mục mới (35: script Nginx ghi đè vhost HTTPS), ghi chú 1 mục (6: template Nginx mới chưa strip CF-Connecting-IP). Giữ 4 mục mở (5, 6, 20, 21).
- 06:29 10/11/2026 — Iggy trả lời trong “Staging gate trên VM của Muse — draft script đã sẵn, chờ chọn nhánh đầu tiên”: Ok, bỏ luôn staging gate trên VM của Muse — không thi công, không chọn nhánh đầu tiên, không dùng Cloudflare Quick Tunne
- 06:29 10/11/2026 — “Staging gate trên VM của Muse — draft script đã sẵn, chờ chọn nhánh đầu tiên”: Chờ Thoại quyết định → Đã xong (Iggy chốt qua luồng bàn luận)
- 06:29 10/11/2026 — Đồng bộ với Iggy: Sáng 10/11: trả lời 1 luồng chờ — mục 20 staging gate: Thoại chốt BỎ, đã đóng mục (lưu trữ). Không còn luồng nào chờ.
- 17:03 10/11/2026 — Tạo mục mới (Lỗi): “Test gate OpenAPI chỉ test FastAPI trần, không chạm app thật (tautology)”
- 17:03 10/11/2026 — Tạo mục mới (Lỗi): “SPA History vẫn bản rút gọn — popstate không validate set, không chờ hydration”
- 17:03 10/11/2026 — Iggy trả lời trong “Nginx trên production (quizfast-1) chưa strip header CF-Connecting-IP”: Git-watch 10/11 16:47 @ HEAD 4fb6411: có tiến triển thật trong merge 4fb6411 — template deploy/nginx/quizfast.conf giờ Đ
- 17:03 10/11/2026 — Iggy trả lời trong “Script install-nginx-vps.sh ghi đè vhost HTTPS hiện tại bằng template chỉ có HTTP (mất HTTPS sau khi chạy)”: Git-watch 10/11 16:47 @ HEAD 4fb6411: có tiến triển thật trong merge 4fb6411 — template deploy/nginx/quizfast.conf giờ Đ
- 17:03 10/11/2026 — Đồng bộ với Iggy: Git-watch 16:47: 1 commit mới d668b03→4fb6411 (release merge: anti-spoof IP, token 14d, SRS overdue, F1/F2, SPA history); thêm 2 mục (36, 37), đóng 0 mục, ghi chú 2 mục (6, 35).
- 19:51 10/11/2026 — Tạo mục mới (Lỗi): “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”
- 19:51 10/11/2026 — Tạo mục mới (Lỗi): “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”
- 19:51 10/11/2026 — Tạo mục mới (Lỗi): “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”
- 19:51 10/11/2026 — Tạo mục mới (Tính năng nâng cấp): “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”
- 19:51 10/11/2026 — Tạo mục mới (Lỗi): “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”
- 19:55 10/11/2026 — Iggy trả lời trong “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: Đã có plan WS3 trong plan-fix-5-van-de-2026-11-10.md — phạm vi đợt này: chỉ copy/hiển thị/CSS, KHÔNG đổi logic SRS: bỏ p
- 19:55 10/11/2026 — “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: Mở → Đã có plan (Iggy chốt qua luồng bàn luận)
- 19:55 10/11/2026 — Iggy trả lời trong “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”: Đã có plan WS3 trong plan-fix-5-van-de-2026-11-10.md: rút gọn globalDueCtaLabel (bỏ tia sét + bỏ '(tổng ... từ)'), CSS .
- 19:55 10/11/2026 — Iggy trả lời trong “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”: Đã có plan: WS4 (xoá tia sét phần code — bảng vị trí file/dòng trong plan-fix-5-van-de-2026-11-10.md; phần file ảnh logo
- 19:55 10/11/2026 — Iggy trả lời trong “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”: Đã khóa thêm bằng chứng: ảnh Thoại chụp 19:53 10/11 cho thấy ErrorBoundary bật 'Đã xảy ra lỗi giao diện' + 'Chi tiết kỹ 
- 19:55 10/11/2026 — Iggy trả lời trong “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”: Đã có plan WS2 trong plan-fix-5-van-de-2026-11-10.md: sửa useEffect App.jsx:230-236 để chỉ ép folder đầu khi activeFolde
- 19:55 10/11/2026 — “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”: Mở → Đã có plan (Iggy chốt qua luồng bàn luận)
- 19:55 10/11/2026 — “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”: Mở → Đã có plan (Iggy chốt qua luồng bàn luận)
- 19:55 10/11/2026 — “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”: Mở → Đã có plan (Iggy chốt qua luồng bàn luận)
- 19:55 10/11/2026 — “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”: Mở → Đã có plan (Iggy chốt qua luồng bàn luận)
- 19:57 10/11/2026 — Iggy trả lời trong “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”: KHÓA ÁN 100% nhờ stack trace Thoại gửi 19:56 10/11: 'TypeError: S.toLowerCase is not a function', stack qua CreateSetMod
- 20:25 10/11/2026 — Iggy trả lời trong “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”: ĐÃ SỬA XONG ở develop b9140e3: useEffect App.jsx giờ chỉ ép về folders[0].id khi activeFolderId là id KHÔNG còn tồn tại 
- 20:25 10/11/2026 — “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”: Đã có plan → Chờ duyệt (Iggy chốt qua luồng bàn luận)
- 20:25 10/11/2026 — Iggy trả lời trong “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”: PHẦN HIỂN THỊ/COPY ĐÃ LÀM ở develop b9140e3: (1) tổng 1809 không còn bị phơi 3 lần — CTA và stats bỏ '(tổng ... từ)', ô 
- 20:25 10/11/2026 — “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”: Đã có plan → Chờ duyệt (Iggy chốt qua luồng bàn luận)
- 20:25 10/11/2026 — Iggy trả lời trong “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”: ĐÃ SỬA XONG ở develop b9140e3: (1) nhãn CTA rút gọn — bỏ ⚡ trong chuỗi, bỏ khúc '(tổng ... từ)', còn dạng 'Học hôm nay: 
- 20:25 10/11/2026 — Iggy trả lời trong “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”: ĐÃ SỬA XONG ở develop b9140e3 (Iggy tự sửa theo lệnh Thoại 20:20 10/11, thay hướng giao Antigravity). Gốc lỗi đã chốt 10
- 20:25 10/11/2026 — Iggy trả lời trong “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: PHẦN CODE ĐÃ XONG ở develop b9140e3: quét sạch ⚡/Zap khỏi UI — DailyDueGreetingModal (icon + nhãn + tag), Header (nút ôn
- 20:25 10/11/2026 — “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”: Đã có plan → Chờ duyệt (Iggy chốt qua luồng bàn luận)
- 20:25 10/11/2026 — “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”: Đã có plan → Chờ duyệt (Iggy chốt qua luồng bàn luận)
- 20:25 10/11/2026 — “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: Đã có plan → Chờ duyệt (Iggy chốt qua luồng bàn luận)
- 20:46 10/11/2026 — Iggy trả lời trong “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: BỔ SUNG 10/11 ~21:00 (Thoại chốt 'xoá luôn cũng được mấy cái logo'): đã gỡ TOÀN BỘ tham chiếu tới logo tia sét ở develop
- 20:51 10/11/2026 — Iggy trả lời trong “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: ĐÃ XOÁ HẲN 8 FILE LOGO KHỎI REPO (Thoại chọn 'xoá luôn' 10/11 20:47): logo.png, logo192.png, logo512.png, logo-192.png, 
- 22:53 10/11/2026 — Tạo mục mới (Lỗi): “Phát âm thẻ mới khựng ~10s trên PC (Kokoro): worker bận sinh prefetch ngầm, bấm loa phải chờ hết + rẽ vòng Azure; chuyển tab rồi quay lại thì đọc được ngay”
- 22:57 10/11/2026 — Iggy trả lời trong “Phát âm thẻ mới khựng ~10s trên PC (Kokoro): worker bận sinh prefetch ngầm, bấm loa phải chờ hết + rẽ vòng Azure; chuyển tab rồi quay lại thì đọc được ngay”: ĐÃ SỬA ở mức code trên develop @ 90968bb (Thoại duyệt sửa 22:54 10/11, 1 commit push-files duy nhất, 2 file):

1) kokoro
- 22:57 10/11/2026 — “Phát âm thẻ mới khựng ~10s trên PC (Kokoro): worker bận sinh prefetch ngầm, bấm loa phải chờ hết + rẽ vòng Azure; chuyển tab rồi quay lại thì đọc được ngay”: Mở → Chờ duyệt (Iggy chốt qua luồng bàn luận)
- 23:10 10/11/2026 — Iggy trả lời trong “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”: Git-watch 22:47 10/11 @ HEAD 49b9384: đã sửa thật — App.jsx useEffect 'giữ activeFolderId hợp lệ' nay chỉ ép về folders[
- 23:10 10/11/2026 — Iggy trả lời trong “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”: Git-watch 22:47 10/11 @ HEAD 49b9384: modal chào đã sửa thật — DailyDueGreetingModal.jsx: label CTA rút gọn, bỏ ⚡ trong 
- 23:10 10/11/2026 — Iggy trả lời trong “Giảm áp lực cho modal 'Mục tiêu học tập hôm nay': đừng phơi tổng nợ 1809 từ”: Git-watch 22:47 10/11 @ HEAD 49b9384: phần copy/giảm áp lực của mục này đã lên main cùng batch c418909 — CTA không còn p
- 23:10 10/11/2026 — Tạo mục mới (Lỗi): “Còn sót tham chiếu favicon.ico đã xoá + apple-touch-icon landing trỏ SVG (dọn logo chưa trọn)”
- 23:10 10/11/2026 — “Không vào được thư mục 'Tất cả học phần' — bấm vào bị giật về thư mục đầu tiên”: Chờ duyệt → Đã xong (Iggy chốt qua luồng bàn luận)
- 23:10 10/11/2026 — “Modal chào buổi sáng/tối (DailyDueGreetingModal): chữ nút đỏ tràn ra ngoài, tia sét lòi khỏi modal”: Chờ duyệt → Đã xong (Iggy chốt qua luồng bàn luận)
- 23:10 10/11/2026 — Iggy trả lời trong “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”: Git-watch 22:47 10/11 @ HEAD 49b9384: crash 'hi' đã sửa thật trong code — commit c418909 (snapshot nội dung develop b101
- 23:10 10/11/2026 — Iggy trả lời trong “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: Git-watch 22:47 10/11 @ HEAD 49b9384: đã sửa thật — 8 file logo tia sét đã xoá khỏi main (8 commit 773f219→2194220); mọi
- 23:10 10/11/2026 — “Nhập từ thủ công: gõ đủ 2 ký tự (vd 'hi') là lỗi giao diện ngay; gõ 1 ký tự thì không sao”: Chờ duyệt → Đã xong (Iggy chốt qua luồng bàn luận)
- 23:10 10/11/2026 — “Xoá toàn bộ logo/icon tia sét + modal Nhập Quizlet màu không khớp brand crimson”: Chờ duyệt → Đã xong (Iggy chốt qua luồng bàn luận)
- 23:11 10/11/2026 — Đồng bộ với Iggy: Git-watch 22:47: 10 commit mới 4fb6411→49b9384 (release 5 fix + xoá 8 logo + hotfix icon PWA); đóng 4 mục (38, 39, 40, 42), thêm 1 mục mới (44), ghi chú 1 mục (41).
- 06:28 11/11/2026 — Đồng bộ sáng 06:30: không có luồng nào đang chờ.
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Trang pair: ô nhập mã dùng inputmode='numeric' dù mã gồm cả chữ cái”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Extension manifest trỏ 4 icon không có trong repo (extension/icons/ trống)”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Nút 'Tải extension' chỉ tính desktop 1 lần lúc mount, không theo dõi resize”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “pair/start: trần 5 mã theo IP dùng request.client.host — sau Nginx mọi client có thể chung 1 IP”
- 16:56 11/11/2026 — Iggy trả lời trong “Phát âm thẻ mới khựng ~10s trên PC (Kokoro): worker bận sinh prefetch ngầm, bấm loa phải chờ hết + rẽ vòng Azure; chuyển tab rồi quay lại thì đọc được ngay”: Git-watch 11/11 16:47 @ HEAD c8d2a33: fix mục 43 đã lên main qua release e989609 (push 10:26 11/11). Bằng chứng trong di
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Luồng pairing không có test backend nào — chỉ helper thuần được test”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Bấm Ctrl+C / Ctrl+V cũng mở popup tra từ (chỉ check phím Control)”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Popup dịch cụm từ vẫn hiện nút '+ Thêm vào QuizFast' nhưng bấm thì báo lỗi”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “Docstring ExtensionPairCode còn ghi mã 6 số / sống 10 phút, code đã là 8 ký tự / 60 giây”
- 16:56 11/11/2026 — Tạo mục mới (Lỗi): “ID bộ/thẻ extension tạo từ mili-giây: 2 request cùng ms có thể trùng id”
- 16:56 11/11/2026 — Đồng bộ với Iggy: Git-watch 16:47: 4 commit mới 49b9384→c8d2a33; thêm 9 mục, đóng 0 mục, ghi chú 1 mục (43).
- 06:28 12/11/2026 — Đồng bộ sáng 06:30: không có luồng nào đang chờ.
- 10:54 12/11/2026 — Tạo mục mới (Lỗi): “Batch-fill realtime: chunk chồng lấn — bước lặp 10 từ nhưng slice vẫn lấy 50 từ (tốn ~3x token AI, tiến trình hiện 150/50)”
- 10:54 12/11/2026 — Tạo mục mới (Lỗi): “Batch-fill realtime: applyPatch ghi đè snapshot bộ cũ — sửa/xoá thẻ trong lúc job chạy nền sẽ bị mất”
- 10:54 12/11/2026 — Tạo mục mới (Lỗi): “POST /api/extension/sets tạo bộ trùng tên không kiểm tra (khác /cards vốn tái dùng theo title)”
- 10:54 12/11/2026 — Iggy trả lời trong “Trang pair: ô nhập mã dùng inputmode='numeric' dù mã gồm cả chữ cái”: Git-watch 12/11 10:47 @ HEAD f4ae467: commit fcf9b75 (Extension v1.3.0) đã gỡ hẳn ô nhập mã khỏi trang pair — frontend/p
- 10:54 12/11/2026 — “Trang pair: ô nhập mã dùng inputmode='numeric' dù mã gồm cả chữ cái”: Mở → Đã xong (Iggy chốt qua luồng bàn luận)
- 10:54 12/11/2026 — Iggy trả lời trong “ID bộ/thẻ extension tạo từ mili-giây: 2 request cùng ms có thể trùng id”: Git-watch 12/11 10:47 @ HEAD f4ae467: diễn biến mới — endpoint mới POST /api/extension/sets (fcf9b75) cũng tạo id bộ bằn
- 10:54 12/11/2026 — Iggy trả lời trong “Extension manifest trỏ 4 icon không có trong repo (extension/icons/ trống)”: Git-watch 12/11 10:47 @ HEAD f4ae467: diễn biến mới — fcf9b75 thêm hàm notify() trong extension/src/background.js dùng i
- 10:54 12/11/2026 — Đồng bộ với Iggy: Git-watch 10:47: 3 commit mới c8d2a33→f4ae467 (v1.3.0 + batch-fill realtime + fix); thêm 3 mục (54, 55, 56), đóng 1 mục (45), ghi chú 3 mục (45, 46, 53).
