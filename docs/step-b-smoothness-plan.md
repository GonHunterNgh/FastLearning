# Plan thực thi Bước B — Tối ưu độ mượt QuizFast (chốt 30/10/2026)

Mục tiêu duy nhất trong phạm vi Thoại yêu cầu: **lật/chuyển thẻ phải mượt** (Phase 1). Mọi thay đổi đi qua branch riêng + PR để duyệt diff trước khi merge vào `main` (squash merge sau khi Thoại duyệt). Không đụng vào production đang chạy cho tới khi merge.

> **Hiệu chỉnh phạm vi (30/10/2026 ~16:08, theo lời Thoại):** Prefetch fen đã sửa xong ở prefetch-v2 (PR #7) — coi như **đóng**. Phase 2–3 trong bản đầu là *đề xuất của Iggy* từ đợt chẩn đoán, **không phải việc Thoại giao** → đã rút khỏi plan thực thi. Riêng mục **đồng bộ ETag** (Phase 4 cũ): Thoại chọn **giữ lại trong plan** — làm sau Phase 1, khi anh cho phép bắt đầu. Việc chính vẫn là Phase 1.

## Cập nhật nền tảng (30/10/2026, 15:54)

Ngay trước khi plan này được chốt, `main` đã nhận merge **prefetch-v2** (commit `71188285`, PR #7 theo spec issue #6: hàng đợi Kokoro trễ theo khoảng cách, phủ mọi bộ, ưu tiên thẻ đến hạn, đóng băng queue theo pha) — do Thoại duyệt ở kênh làm việc còn lại. Hệ quả:
- Phase 1 (cô lập cú lật) **không bị ảnh hưởng** — v2 không đụng tới cơ chế vẽ/lật thẻ. Đây là việc duy nhất còn lại trong plan.
- Prefetch thuộc phạm vi của v2 và đã xong — không sửa lại.
- Mọi phân tích âm thanh/prefetch trước thời điểm merge là trên code pre-v2 (checkout `0c73dbd`).

## Bằng chứng làm căn cứ

- Lật thẻ gửi **0 request** lên server (log phiên học) → bệnh nằm ở client.
- Test của Thoại: lag **cả 2 chiều** lật (Anh→Việt và Việt→Anh) → không phải riêng dây âm thanh; khâu vẽ lại toàn màn hình là nghi phạm chính, cộng hưởng với máy nóng (Air không quạt, Kokoro worker ăn CPU nền).
- Bản thân thẻ đã lật bằng CSS 3D (`rotateY`) — đúng chuẩn. Vấn đề: `isFlipped` nằm ở state tầng cao nhất của `LearnMode.jsx` (**1.838 dòng**); mỗi lần lật, toàn bộ component chạy lại + rà soát cả cây giao diện; các panel con nặng (gợi ý bộ từ, hàng đợi ôn tập, tiến độ) không được memo hoá; listener phím tắt và effect phát âm bị đăng ký lại sau mỗi lần lật (dep array chứa `isFlipped` cùng ~15 biến khác).
- Âm thanh: Kokoro bị ép bật (`storage.js` ghi đè `useLocalKokoroTTS=false` thành `true`); khi phát, Kokoro được thử **trước** cả khi server đã có MP3 (server trả cache trong 4–55ms). Prefetch đưa cả câu ví dụ vào hàng đợi WASM tuần tự 1 luồng.
- Đồng bộ: `/api/sync/data` = 542 KB, tải lại toàn bộ mỗi lần vào app, từng bị gọi 2 lần trong 45 giây; server dựng mất ~0,2s, gzip còn 130 KB (phía server đã ổn).

## Phase 1 — Cô lập cú lật thẻ (ưu tiên cao nhất)

**File chính:** `frontend/src/components/LearnMode.jsx`, có thể kèm `frontend/src/hooks/useStudySession.js`.

1. Tách các khối giao diện nặng không liên quan tới cú lật thành component con có `React.memo`: panel gợi ý bộ từ đến hạn, panel hàng đợi/tiến độ, thanh công cụ tĩnh. Props truyền xuống phải ổn định (hằng số/callback `useCallback`, dữ liệu đã `useMemo`) để memo có tác dụng thật.
2. Thu hẹp bề mặt re-render của cú lật: chỉ khu vực thẻ (`.flashcard-*`) nhận `isFlipped`/trạng thái kéo-thả; phần còn lại của màn hình không re-render khi chỉ lật.
3. Ổn định listener phím tắt: thu gọn dep array về các handler đã `useCallback` hoá, tránh gỡ/đăng ký lại sau mỗi cú lật.
4. Không đổi hành vi: thứ tự thẻ, phím tắt (Space/1/2/S/E/X, Ctrl+Z), hiệu ứng vuốt, chế độ tập trung giữ nguyên.

**Kiểm chứng:** test hiện có của repo phải xanh; đo cảm tính bằng phiên học thử sau khi deploy thử lên branch preview (chỉ khi Thoại yêu cầu) — tiêu chí đạt: lật thẻ không còn khựng cả màn hình, panel xung quanh đứng yên.

## Phase 2 + 3 — ĐÃ RÚT khỏi plan (30/10/2026)

- Thứ tự phát âm / nút tắt Kokoro: đề xuất cũ của Iggy, Thoại không giao — không làm.
- Prefetch: Thoại đã sửa xong ở prefetch-v2 (PR #7) — đóng.

## Mục giữ lại — Đồng bộ nhẹ (ETag)

**File:** `backend` (route `/api/sync/data`), `frontend/src/services/auth.js` và nơi gọi `fetchUserData`.

1. Server gắn **ETag/phiên bản dữ liệu**; client gửi kèm mốc hiện có → chưa đổi thì trả **304** thay vì 542 KB.
2. Khử việc gọi `fetchUserData` 2 lần khi vào app (gom về 1 lần duy nhất cho mỗi lần mở/đăng nhập).
3. Không đổi định dạng dữ liệu đồng bộ (delta sync giữ nguyên) để tránh rủi ro mất dữ liệu học tập.

## Ngoài phạm vi đợt này

- Bước A (chạy `mac_worker.py` render 3.972 job pending) là việc vận hành trên Mac, không phải code — làm riêng khi Thoại sắp xếp thời gian máy.
- Dọn 20 job `processing` đang treo trong `render_jobs` (đưa về pending) — thao tác dữ liệu, xin ý kiến riêng trước khi chạy.

## Quy trình

Branch `fix/step-b-smoothness` từ `main` mới nhất → commit theo từng phase (mỗi phase 1 commit, thông điệp rõ ràng) → mở PR kèm bản plan này → Thoại duyệt diff → squash merge → hệ thống tự deploy (timer 30 phút) → theo dõi phiên học thật để xác nhận hết lag.
