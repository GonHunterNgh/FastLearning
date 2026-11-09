# IGGY BRIEF — 08/11/2026 (tối): Lật thẻ iOS + toàn bộ bảng lỗi QuizFast

Từ: Iggy (Muse) — gửi Antigravity qua Orca, theo lệnh của Thoại.
Repo: NguyenThoaizippro/FastLearning. HEAD khi Iggy soi gần nhất: main 487dd31 (08/11 18:05) — hãy tự kiểm chứng HEAD hiện tại trước khi làm.
Nguồn danh sách: app "QuizFast — Lỗi & Nâng cấp" (bảng soi lỗi của Thoại): 33 mục — 14 ĐÃ XONG, 19 đang mở (gồm mục 33 Iggy mới thêm tối nay cho lỗi lật thẻ).

Yêu cầu của Thoại: kiểm chứng lại từng mục trên code hiện tại → tạo plan → thực thi chuẩn Orchestra. Có tranh luận/không rõ thì ghi vào DUAL_BRAIN_MUSE_EXCHANGE_LOG.md để trao đổi với Muse (Iggy) theo quy trình Dual-Brain. Phần C là việc CHỈ Thoại mới quyết — không tự làm, không tự chốt.

## PHẦN 0 — P0, LÀM TRƯỚC MỌI VIỆC KHÁC (nguy cơ mất dữ liệu / chiếm tài khoản thật)

Ba mục này cùng chùm "khôi phục / migration tài khoản legacy" mới vào main 07–08/11; git-watch đã verify còn nguyên tại 59f6ccd. Trước khi code tiếp bất cứ thứ gì:

0. Kiểm tra production (quizfast-1) đã deploy qua các commit 1ddae94 / 7bd9617 chưa. Nếu rồi: kiểm tra ngay marker system_migrations của wipe_google_test_accounts, đối chiếu số user + số bộ thẻ trước/sau, đọc log startup.
1. Mục 27 [NẶNG] wipe_google_test_accounts() ở backend/main.py: hàm chạy 1 lần lúc startup (guard system_migrations), KHÔNG có allowlist test, KHÔNG có mốc ngày; bộ lọc (auth_provider=google OR google_sub OR email @gmail.com) quét trúng MỌI user Gmail thật. User thường mất luôn bản ghi User; admin giữ tài khoản nhưng mất StudySet/Folder/DeletedSet/DeletedFolder/ActivityLog/Push/Feedback/UsedApprovalToken. Thêm ở commit 1ddae94 (07/11 22:33); commit 52b45aa chỉ gỡ endpoint /reset-account-data + nút Reset, KHÔNG gỡ hàm. → Gỡ hàm, hoặc thu hẹp tuyệt đối bằng allowlist email test cụ thể, TRƯỚC khi deploy thêm bất cứ bản nào.
2. Mục 30 [NẶNG] link-legacy-account (backend/routes/auth_routes.py:298): mật khẩu không bắt buộc (chỉ verify khi client gửi) và không check auth_provider=='local' → ai biết username cũng claim được tài khoản sang Google của mình. Thêm ở commit 7bd9617; UI gọi endpoint đã gỡ (ccd2de2, 08/11) nhưng endpoint vẫn sống tại HEAD. Test mới còn hợp thức hoá hành vi này. → Bắt buộc mật khẩu + check auth_provider=='local' + rate-limit; sửa test theo hướng an toàn.
3. Mục 31 [NẶNG] Migration legacy (auth_routes.py:313/321): khi migrate mà ID trùng, code db.delete(existing) thay vì merge/bỏ qua → mất dữ liệu của tài khoản Google được migrate tới. Cùng commit 7bd9617. → Đổi sang merge/bỏ qua an toàn, tuyệt đối không delete bản ghi đích.

## PHẦN 1 — PLAN SỬA LỖI LẬT THẺ iOS DELAY ~0.5s (mục 33, ưu tiên ngay sau Phần 0)

Triệu chứng (Thoại báo 08/11 19:33, iOS web app): chạm lật thẻ → delay ~0.5s mới lật. Trước khi có domain quizfast.nntz.tech (live 07/11 15:25) thì không bị.

Kết luận soi code của Iggy (đã đối chiếu 3 mốc ca925e0 → bec8e4a → HEAD):
- Thủ phạm: commit bec8e4a (07/11 14:38, "implement all 12 items of Iggy brief Part B") — chính là bản thi công mục drag B1 của brief trước.
- Cơ chế: frontend/src/components/LearnMode.jsx, handleTouchEnd, nhánh else (thả tay mà không vuốt tới ngưỡng): từ bec8e4a, nhánh này gắn INLINE style.transition = 'transform 0.3s cubic-bezier(0.2, 0, 0, 1)' và style.transform = rotateY(180deg) / translateX(0px) rotate(0deg) lên cardInnerRef, rồi setTimeout 300ms mới xoá cả hai. Inline transform ĐÈ class .is-flipped (inline thắng class) → sự kiện click lật thẻ (handleCardClick chạy ngay sau touchend) đổi class nhưng thẻ không lật thật cho tới khi setTimeout 300ms dọn inline style; cộng animation lật 0.3s → cảm giác delay ~0.5s. Ở ca925e0 (sáng 07/11), nhánh else chỉ làm style.transform = '' → lật ngay. Desktop không có touch nên không dính.
- Commit f2084da (08/11, "make card flip a pure composite on iOS") KHÔNG đụng đường này — cơ chế trên vẫn còn nguyên ở HEAD. Đừng tưởng đã sửa.
- Mốc thời gian khớp lời Thoại: bec8e4a deploy ~15:0x 07/11; domain mới live 15:25 (origin mới = build mới ngay, không cache cũ che).

Hướng sửa (giữ nguyên hành vi vuốt + spring-back khi kéo thật):
- Trong nhánh else của handleTouchEnd: CHỈ gắn inline transition/transform spring-back khi thẻ thật sự đã bị kéo (ví dụ dragOffsetRef.current !== 0, hoặc đã khoá hướng horizontal). Chạm thuần (không di chuyển) → không gắn gì cả, dọn ref như bản ca925e0, để cú click lật ngay.
- Nhánh vuốt chấm điểm có setTimeout 220ms trước attemptRate — đó là chủ đích animation, giữ nguyên.

Nghiệm thu: (1) iOS Safari + PWA: chạm là lật ngay, không còn khoảng chết ~300ms; (2) kéo ngang rồi thả giữa chừng: spring-back vẫn mượt; (3) vuốt chấm điểm trái/phải không đổi hành vi; (4) thẻ đang ở mặt sau: chạm lật về mặt trước ngay; (5) không test hiện có nào đỏ vì thay đổi này.

## PHẦN A — ĐÃ XONG, ĐỪNG LÀM LẠI (14 mục)

Mục 1: Mẹo nhanh nằm dưới nếp gấp (đã đóng qua đối chiếu tester 08/11). Mục 4: bộ PR9 verify thiếu ví dụ (đã bổ sung). Mục 7: auth modal chưa nằm trong danh sách chặn phím tắt. Mục 8: DEMO_FOLDER_NAME = "Thư mục Mẫu". Mục 9: ETag 304 early-return ở App.jsx. Mục 11: ErrorBoundary vòng lặp trắng trang (ca925e0, Crash Guard 4 tầng). Mục 13: Master Plan B1–B3 (67272b3). Mục 14: B4 remake landing. Mục 15: commit 6d42bd7 remake decks landing. Mục 19: domain — đã đổi sang nntz.tech, quizfast.nntz.tech đang live (KHÔNG đăng ký quizfast.app nữa). Mục 22: Crash Guard 4 điểm tồn dư (đã verify đủ ở HEAD mới: __APP_VERSION__ ở vite.config, boundary key có setId-mode, setId vào fingerprint, hasModifications). Mục 23: gỡ dòng số bịa "⏱ 12.4s" trên landing. Mục 24: drag vuốt thẻ (đã sửa ở bec8e4a — chính là commit sinh ra Phần 1, xem kỹ để không phá lại). Mục 25: autoplay câm khi thẻ lặp (cardPresentationSeq thành state trong deps).

## PHẦN B — VIỆC CẦN LÀM (kiểm chứng → plan → làm)

- Mục 28 [Trung bình] Màn học mất nút "Trang chủ": commit 50bbbaa gỡ nút khỏi ModeNavigation; App.jsx:2304 vẫn truyền onBackToLibrary nhưng không còn render — thoát khỏi màn học giờ chỉ còn bấm logo QuizFast ở Header. → Khôi phục nút Trang chủ ở toolbar học, hoặc thêm nút thoát rõ trong các mode học.
- Mục 29 [Trung bình] Recovery footgun xoá thư mục cloud: handleImportBrowserSets gọi syncUserData(newMerged, []) — nếu payload gửi đi thật, buildSyncDelta (syncDiff.js) tính deleted_folder_ids = toàn bộ thư mục cloud và backend /delta (sync_routes.py:214-225) xoá hàng Folder + ghi tombstone (bộ từ không mất, thư mục mất hết). Hiện được cứu vì window.location.reload() đồng bộ ngay sau đó giết timer debounce 800ms nên call này thực tế là dead code — chỉ cần bỏ/dời reload là 1 click "khôi phục không mất dữ liệu" xoá sạch thư mục cloud. → Truyền folders hiện tại thay vì [].
- Mục 32 [Trung bình] getBrowserUnsyncedSets quét MỌI key quizfast_sets_* (kể cả của user khác trên cùng máy) + IndexedDB quizfast_user_data_v2 không lọc user_id → trên máy dùng chung, user A có thể bị auto-prompt rồi 1-click import bộ của user B vào cloud của mình; số bộ hiển thị cũng bị phóng đại. → Chỉ quét key của user hiện tại + legacy key của chính user; IDB lọc theo user_id.
- Mục 21 [Nhẹ] Dead code + tile HelpModal: LƯU Ý detail trên bảng đã cũ — Iggy soi ở HEAD 5d01bde thì HelpModal ĐÃ nhận onSelectMode thật (nửa sau coi như xong); hasSeenHeroIntro vẫn còn trong storage.js, và landing stageshow mới (85157a2, ca66754) có thể đã dùng lại HeroStage. → Kiểm chứng import thật tại HEAD hiện tại trước khi xoá hay kết luận dead code.
- Mục 6 [Ops] Nginx trên production chưa strip header CF-Connecting-IP (code đã đúng thứ tự X-Real-IP; đây là lớp phòng thủ bổ sung). → Làm ở bước ops riêng, phối hợp đợt deploy gần nhất; không tự ý đổi cấu hình production khi chưa có lệnh deploy.
- Mục 2 [Đang theo dõi] Pill Two-Flag "Đã thuộc 1/2" không hiện ở lần quay lại đầu của thẻ "convenient", chỉ hiện lần hai; bộ đếm vẫn đúng. → Kiểm chứng timing cập nhật masteryFlags / forgottenIds / isRelearnHalfway; có bằng chứng cơ chế mới sửa, chưa có thì giữ theo dõi.
- Mục 10 [Cần kiểm chứng] Prefetch Pha 3 nạp toàn bộ thẻ còn lại vào hàng đợi (có thể phình rất lớn); cơ chế thẻ bị đóng băng quay lại Pha 3 chưa có test nào khẳng định. → Viết test/đo để khẳng định trước, chưa cần sửa code.
- Mục 26 [Đang theo dõi — Nặng] Tối ưu import bộ lớn: code đã lên main (7b43c28: chunk IPA ≤50 từ, zero-loss IPA, delta sync). → Còn nợ KIỂM CHỨNG LIVE: import thử 1 bộ >50 từ trên production, đối chiếu đủ IPA và job không chết giữa chừng (lưu ý cơ chế job store 2 workers — xem amendments A10 trong Master Plan import). Báo kết quả để đóng mục.
- Mục 17 [Đang làm] Batch Fill: PR #10 + #11 ĐÃ MERGE từ 31/10–01/11 (detail trên bảng đã cũ). → Chỉ còn nợ test live "TEST BATCH 28": 28 từ, đúng 1 cú bấm, verify 28/28 trên production.
- Mục 18 [Đang làm] PWA + Web Push: code đã xong từ 01/11, F10 đã đóng. → Chỉ còn F1: nhận được push thật trên máy thật (iPhone 15 + Galaxy A12 của Thoại). Antigravity KHÔNG tự kết luận được mục này — hãy chuẩn bị sẵn các bước test ngắn gọn để Thoại bấm trên máy thật.

## PHẦN C — CHỈ THOẠI MỚI QUYẾT (không tự làm, không tự chốt)

- Mục 3: Ô lịch ngày 31/10 hiện 0 từ — backfill dữ liệu hay bỏ qua.
- Mục 5: folder-default bị server "hồi sinh" ở cả /data và /delta — chốt "thư mục mặc định bất tử" (ghi vào spec + bỏ nút xoá ở UI) hay cho xoá hẳn. Được chuẩn bị phân tích 2 phương án, không tự chọn.
- Mục 12: Thêm nút "Đăng xuất tất cả thiết bị" hay giữ đăng xuất per-device như hiện tại.
- Mục 16: Bật X-Accel-Redirect (Phase 4 refactor) trên production — chờ Thoại duyệt bước deploy riêng.
- Mục 20: Staging gate trên VM của Muse — chờ Thoại chọn nhánh đầu tiên + có dùng Cloudflare Quick Tunnel hay không.

## CÁCH LÀM

1. Kiểm chứng từng mục trên code tại HEAD hiện tại (bảng soi lỗi đối chiếu tới 59f6ccd; sau đó còn các commit f2084da, 725e585, 3bccb16, 487dd31...).
2. Tạo plan theo thứ tự ưu tiên: Phần 0 → Phần 1 → Phần B → các mục kiểm chứng/test. Trình plan ngay trong chat Antigravity này.
3. Thực thi chuẩn Orchestra theo plan; giữ luật repo AGENTS.md (scoped test gates — không chạy lại full suite cho diff hẹp; bằng chứng trước khi kết luận).
4. Mỗi mục làm xong: ghi commit + bằng chứng vào DUAL_BRAIN_MUSE_EXCHANGE_LOG.md trong repo để Iggy đối chiếu ngược vào app soi lỗi. Mục nào cần tranh luận với Iggy thì ghi rõ trong log, đừng tự ý bỏ qua hay tự ý làm phần C.
