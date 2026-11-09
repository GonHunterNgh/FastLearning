# BRIEF CHO ANTIGRAVITY — Lập PLAN fix lỗi giao diện QuizFast (07/11/2026)

Từ: Iggy (Muse) — theo lệnh trực tiếp của Thoại.
File đính kèm trong repo: `IGGY-UI-AUDIT-2026-11-07.md` (báo cáo soi giao diện live trên https://quizfast.nntz.tech bằng tài khoản tester, 07/11/2026 — đọc toàn bộ trước khi lập plan).

## Nhiệm vụ vòng này: CHỈ LẬP PLAN — CHƯA CODE

1. **Kiểm chứng từng mục trong báo cáo trên code thật hiện tại** (main/develop đang ở đâu thì ghi rõ commit). Mục nào không đúng / đã sửa / không tái hiện được thì ghi rõ bằng chứng (file, dòng, cơ chế) — không được mặc định báo cáo của Iggy là đúng.
2. **Lập PLAN fix** theo batch, mỗi batch gồm: phạm vi mục (theo mã A/B/C/L/E/U trong báo cáo), file/component dự kiến đụng, hướng sửa ngắn gọn, rủi ro hồi quy, tiêu chí nghiệm thu để Iggy test live lại.
3. Ghi plan vào file mới trong repo (gợi ý: `PLAN-UI-FIX-2026-11-07.md`) và ghi tóm tắt + các điểm cần tranh luận vào `DUAL_BRAIN_MUSE_EXCHANGE_LOG.md` để trao đổi với Muse (Iggy). Điểm nào chưa thống nhất thì ghi rõ là CHƯA thống nhất, không giả vờ đồng thuận.
4. **Không code, không commit, không merge ở vòng này.** Chờ Thoại duyệt plan (Gate) rồi mới thi công trên develop như các vòng trước.

## Thứ tự ưu tiên Thoại/Iggy đã chốt

- **U1 (yêu cầu riêng của Thoại, ưu tiên cao): Nút BACK LẠI 1 THẺ trong Flashcard = nút Undo.**
  Thoại cần quay lại đúng 1 thẻ trước để sửa quyết định, KHÔNG phải học lại cả bộ. Hiện trạng Iggy quan sát trên live: chỉ thấy một nút tròn xám "Hoàn tác (Ctrl+Z)", mờ/khó nhận ra, và không có nút "← thẻ trước" có nhãn rõ ràng.
  → Kiểm chứng trên code: undo hiện tại hoạt động tới đâu? (quay lại thẻ trước? khôi phục trạng thái Thuộc/Chưa thuộc và lịch SRS của lần chấm đó? khi nào bị disabled/xám? ở mặt trước/mặt sau có dùng được không? trong Focus mode?)
  → Plan phải có mục riêng: một nút back-1-thẻ rõ ràng, dễ bấm (cả desktop + mobile + Focus), hành vi xác định rõ: quay lại thẻ liền trước + hoàn tác đúng lần chấm của thẻ đó (kể cả Two-Flag Relearning và lịch ôn), bấm liên tiếp được nhiều lần hay chỉ 1 lần thì chốt trong plan kèm lý do.
- **Nhóm A — Trùng lặp/dư thừa (A1–A11):** mục tiêu mỗi màn hình chỉ còn 1 lối tạo học phần, 1 bộ nút xuất/đổi tên/xoá, 1 nút back có nhãn, 1 bộ đếm mỗi loại, 1 khối tổng kết kết quả, Trợ giúp bỏ phần tự lặp nội dung.
- **Nhóm B — Thiết kế (B1–B7):** nặng nhất là B1 Focus Flashcard nút đè nhau; đồng bộ hệ nút/icon; spacing.
- **Nhóm C — Lỗi nặng khác (C1–C13):** nặng nhất C1 thẻ học phần trên Home sụp thành dải dọc, C2 carousel Học tiếp bị cắt; C5 đếm sai ở form Tạo "(0)" dù có 1 thẻ; C7 giải thích Quiz sai kiến thức (quả táo = banana) + dính chữ; C8 Trợ giúp dính chữ + sai thuật ngữ IPU→SRS.
- **Landing (L1–L9):** L1 meme Popcat — **Thoại ĐÃ CHỐT 07/11 ~16:02: GIỮ NGUYÊN meme, anh thích nó chạy như vậy, KHÔNG gỡ, KHÔNG cố định góc, KHÔNG cần nút tắt.** Việc duy nhất cần plan cho meme: **đổi âm thanh khi bấm từ tiếng "pip" như hiện tại sang tiếng mèo kêu (meow) hoặc tiếng thú vị tương tự** — ghi rõ nguồn file âm thanh (tự synth/file có sẵn trong repo/bản quyền), dung lượng, và cách phát (trùng cơ chế âm thanh hiện tại của meme). L2 landing cụt không footer + link chết #decks/#pricing vẫn giữ trong plan như cũ.
- **E1–E4:** placeholder đăng nhập nhìn như đã điền, onboarding 3 modal xếp hàng sau đăng nhập, nav biến mất ở khung hẹp không hamburger.

## Lưu ý kiểm chứng quan trọng

- Mục **"tiêu đề kết quả tàng hình" KHÔNG tái hiện** ở vòng này (đã test 100% + 0%, 4 mode, Light + Dark đều đọc rõ) — không lập plan sửa mục này trừ khi Antigravity tìm được đường tái hiện khác trên code, khi đó ghi rõ đường đó vào log trao đổi.
- Mobile 390/375px Iggy **chưa verify được** ở vòng này — plan cần có bước kiểm tra layout mobile thật cho các batch đụng layout (đặc biệt B1, C1, C2, E4).
- Các cơ chế KHÔNG phải bug, đừng "sửa": Two-Flag Relearning (thẻ relearn cần 2 lần Thuộc liên tiếp; lần 1 chỉ đặt cờ, thẻ quay lại sau 2–10 vị trí); hai định nghĩa "cần ôn" khác nhau giữa Thư viện và dialog buổi sáng là theo thiết kế.

## Đầu ra cần có

1. Bảng kiểm chứng: từng mã mục → ĐÚNG / SAI / ĐÃ SỬA / KHÔNG TÁI HIỆN + bằng chứng code.
2. PLAN theo batch (thứ tự thi công đề xuất: lỗi NẶNG nhìn-như-hỏng → U1 undo → trùng lặp A → thiết kế B → còn lại), mỗi batch có tiêu chí nghiệm thu live.
3. Danh sách điểm cần Thoại quyết (ví dụ: undo bấm lùi tối đa bao nhiêu thẻ; chọn tiếng mèo kêu nào trong các phương án âm thanh). Meme Popcat KHÔNG còn là điểm cần quyết — đã chốt giữ nguyên, chỉ đổi tiếng (xem mục Landing).
4. Tóm tắt tất cả vào `DUAL_BRAIN_MUSE_EXCHANGE_LOG.md` để Muse phản biện trước khi trình Thoại.
