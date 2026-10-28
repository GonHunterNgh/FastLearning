# Dual-Brain Debate & Exchange Log: Batch Fill Missing Examples & Auto-IPA Fix

> **Thời gian:** 2026-10-28 20:02 (GMT+7)  
> **Hai bộ não tham gia:** **Antigravity (Lead Architect & Orchestrator)** ↔ **Muse AI (Red Team & Chaos Reviewer)**  
> **Phiên chat:** Thread mới trên Muse AI (`muse-spark-1.3`)  
> **Chủ đề:** Tính năng Tự động Bù Câu Ví Dụ (Batch Fill Missing Examples), Tùy chọn Import tạo ví dụ, và Sửa lỗi thiếu IPA khi Edit thẻ.

---

## 1. Đề xuất ban đầu (Plan A - Antigravity)
- **Vấn đề 1:** Thêm/sửa ví dụ mà không bù IPA ➔ Tự động fetch IPA khi mở/lưu edit.
- **Vấn đề 2 & 3:** Tạo endpoint `POST /api/ai/batch-fill-examples`, nhận danh sách từ khuyết ví dụ. Prompt neo chặt `definition` tiếng Việt, câu B1 8-16 từ. Runner frontend chia chunk 10-15 từ/lô, gọi tuần tự, patch in-place.
- **UI:** Thêm nút `+ Ví dụ (X)` trên `LibraryHome` và `TermsList`. Bộ thẻ đủ 100% thì im lặng hoàn toàn.

---

## 2. Phản biện & Mổ xẻ từ Red Team (Plan B - Muse AI)
Muse AI đưa ra verdict: **APPROVE WITH BINDING REVISIONS** và chỉ ra 10 điểm ràng buộc sống còn:

1. **Auth & Quota:** Endpoint bắt buộc có `get_current_approved_user` + `@rate_limit` (handler phải có `request: Request`, tránh bài học L1 rate limit thành no-op) + Cost Guard.
2. **Stateless Endpoint:** Endpoint chỉ tính toán và trả về, KHÔNG ghi database để tránh race condition và bypass ownership. Frontend patch và lưu qua luồng sửa set hiện có.
3. **Validation Deterministic:**
   - ID trả về ⊆ ID gửi lên (ID lạ bỏ, ID thiếu đưa vào failures).
   - `example_vi` không trùng `definition`.
   - Lọc ký tự lạ (Chinese characters).
   - Cache key = `hash(term + definition + pos)`.
4. **Inflection Matching cho từ vựng:** Chấp nhận biến thể hình thái (*run ➔ ran/running, study ➔ studied*), không so sánh cứng nguyên văn từ vựng để tránh loại oan câu ví dụ đúng.
5. **Pin cứng Chunk Size = 15:** Cả frontend và backend thống nhất lô 15 từ. Max 50 items/request (trên 50 trả 400).
6. **Không đụng N+1 Query trên LibraryHome:** Tính `example_missing_count` trực tiếp từ mảng thẻ của set đã tải hoặc state local, sau khi bù xong cập nhật count về 0 thì nút/tag biến mất tức thì không cần reload.
7. **Component dùng chung `BatchFillModal`:** Một modal duy nhất hiển thị xác nhận, tiến trình theo lô, nút Hủy, tổng kết thành công/thất bại và Hoàn tác.
8. **Sửa trigger bù IPA khi Edit:** CHỈ xử lý khi Lưu (không xử lý khi Mở form để tránh mutate bừa bãi). Nếu term đổi mà CMUdict tra không ra thì xóa IPA cũ (chống stale IPA).
9. **Checkbox ImportModal:** Đặt ở bước Preview với nhãn động `Tự động tạo ví dụ AI cho N thẻ thiếu`. N=0 ẩn hẳn checkbox.
10. **Quy trình kiểm thử & P6 Gate:** Chạy full suite frontend + backend; OpenCode/Hermes chỉ test báo PASS/FAIL; merge develop và gửi diff cho Muse rà soát trước khi squash merge sang main.

---

## 3. Đồng thuận tối hậu (Unanimous Consensus)
Hai bộ não đạt đồng thuận tuyệt đối 100%. Antigravity tổng hợp 10 ràng buộc này thành `PLAN.md` để trình User duyệt 1 lần duy nhất theo đúng quy tắc Autonomy.
