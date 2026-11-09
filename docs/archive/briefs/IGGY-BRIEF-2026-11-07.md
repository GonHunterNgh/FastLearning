# BRIEF TỪ IGGY (CLAUDE) → ANTIGRAVITY — QuizFast: việc chưa làm + cập nhật trạng thái
Ngày: 07/11/2026. Nguồn: Iggy đối chiếu app "QuizFast — Lỗi & Nâng cấp" với nhật ký git-watch (review code từng commit trên main) và SOI CODE THẬT tại main HEAD ca925e0 sáng 07/11/2026.

## YÊU CẦU
1. KIỂM CHỨNG lại từng mục ở Phần B trên code hiện tại trước khi kết luận — đừng tin mô tả suông. Bài học mới nhất: ghi chú drag của git-watch đúng kết quả nhưng sai một nửa cơ chế (xem mục B1, Iggy đã soi code và đính chính).
2. MAKE PLAN: thứ tự ưu tiên + cách sửa + test cho từng mục.
3. Có điểm nào cần tranh luận, ghi vào DUAL_BRAIN_MUSE_EXCHANGE_LOG.md để trao đổi với Muse (Iggy) theo quy trình Dual-Brain như thường lệ.

## PHẦN A — ĐÃ XONG, ĐỪNG LÀM LẠI
- ErrorBoundary / Crash Guard 4 tầng: đã thi công ở ca925e0 (07/11), live hết sập ở cửa vào (Iggy kiểm chứng 11:33).
- Master Plan B1 + B2 + B3 và B4 (remake landing): đã thi công, lên main ở 67272b3 (06/11), P6 review PASSED, đã deploy.
- Commit 6d42bd7 (remake decks /home): đã trên main từ 06/11.
- Batch Fill PR #10 + PR #11: ĐÃ MERGE từ 31/10 và 01/11 (hồ sơ cũ ghi "chờ merge" là sai). Chỉ còn nợ test live ở mục B11.
- PWA cài app + Settings "Cài đặt ứng dụng": đã thi công từ 01/11, mục F10 đã đóng. Chỉ còn F1 ở Phần C.

## PHẦN B — VIỆC CẦN LÀM (kiểm chứng → plan → sửa)
B1. [Trung bình] Drag vuốt thẻ — verdict soi code của Iggy tại HEAD ca925e0:
- LearnMode.jsx:185 khai báo [dragOffset, setDragOffset] nhưng setDragOffset KHÔNG được gọi ở bất kỳ đâu → state dragOffset luôn 0.
- Đường kéo thật là native touchmove ghi thẳng cardInnerRef.style.transform = translateX + rotate (LearnMode.jsx ~dòng 693): chuỗi transform này THIẾU rotateY(180deg) → thẻ đang lật (mặt sau) khi bị kéo sẽ mất mặt sau.
- Card3DContainer.jsx:55: class is-dragging cần isDragging && dragOffset !== 0 → không bao giờ áp; style React ở Card3DContainer.jsx:59–64 có ghép rotateY đúng nhưng không bao giờ chạy vì dragOffset = 0; tint qua props cũng chết (may là handler native tự gắn class tint nên tint vẫn hiện).
- Đính chính ghi chú cũ: KHÔNG phải lỗi transition 0.3s — isDragging state có được gọi và style có transition:'none' khi kéo. Lỗi thật: 2 đường drag song song, 1 đường chết, đường sống thì làm mất mặt sau của thẻ đang lật.
- Cần làm: hợp nhất về 1 đường drag duy nhất; transform khi kéo phải giữ rotateY(180deg) khi isFlipped; dọn state/class chết.

B2. [Trung bình] Autoplay câm khi thẻ cuối lặp lại — ĐÃ XÁC NHẬN trên code HEAD ca925e0:
- Effect autoplay trong LearnMode.jsx có deps [currentCard?.id, isFlipped, autoPlay, isDefinitionFirst, parsedFront?.cleanWord, currentCard?.term, handleSpeak]; occurrenceKey = `${currentCard.id}:pres_${cardPresentationIdRef.current}` chỉ tính trong thân effect, KHÔNG nằm trong deps.
- handleSpeak là useCallback deps [] → ổn định tuyệt đối, không cứu được.
- attemptRate có tăng cardPresentationIdRef.current (LearnMode.jsx ~dòng 625) nhưng khi thẻ cuối lặp lại và người học chấm từ mặt trước (isFlipped false → false), KHÔNG dep nào thay đổi → effect không chạy lại → không phát âm. Đúng triệu chứng L7.
- Cần làm: đưa bộ đếm trình chiếu thành state/dep thật để effect chạy lại đúng mỗi lần trình chiếu.

B3. [Nhẹ] Landing vẫn còn dòng số minh họa bịa "⏱ 12.4s • Đã ghép hoàn tất 6/6" dưới thẻ mẫu (tồn dư qua 2 lượt review, bản B4 chưa gỡ). Gỡ hoặc thay bằng nội dung không có số bịa.

B4. [Nhẹ] Crash Guard (ca925e0) còn 4 điểm tồn dư: (1) __APP_VERSION__ không được define ở đâu trong repo → BUILD_VERSION luôn 'v3', lớp chống loop theo build_version không phân biệt được bản deploy; (2) ErrorBoundary gọi recordCrashAndCheckSafeMode 3 tham số nhưng hàm chỉ nhận 2 → setId bị bỏ khỏi fingerprint; (3) key của StudyModeErrorBoundary đóng băng sau lần safe-recovery đầu (boundaryKey=1 truthy) → đổi mode/bộ không remount để xoá lỗi cũ; (4) sanitizeSetsData nhánh non-array trả sanitized:[] nhưng hasModifications:false. Đề xuất: define __APP_VERSION__ trong vite.config, đưa setId vào fingerprint, key boundary dạng `${boundaryKey}-${setId}-${mode}`, sửa cờ hasModifications.

B5. [Nhẹ] Dead code sau 6d42bd7: QuizFastHeroStage.jsx + hasSeenHeroIntro/markHeroIntroSeen không còn import nào (chỉ test còn dùng); tile bento trong HelpModal vẫn onSelectMode={onClose} → bấm tile chỉ đóng modal, không mở chế độ học (tồn tại từ c8f96ba).

B6. [Nhẹ — chưa kết luận] HelpModal mục "💡 Mẹo nhanh": commit 3288204 (03/11) đã sửa cấu trúc (body cuộn + footer cố định + card riêng) nhưng tester live 06/11 vẫn thấy nằm dưới nếp gấp khi mở lần đầu; test của commit chỉ là grep-source. Cần kiểm chứng chiều cao render thật trên viewport chuẩn rồi kết luận đóng hay sửa tiếp.

B7. [Đang theo dõi] Pill Two-Flag "Đã thuộc 1/2" không hiện ở lần quay lại đầu của thẻ "convenient", hiện từ lần quay lại thứ hai (tester quan sát 05/11 + 06/11; bộ đếm vẫn đúng). Gợi ý soi: điều kiện isRelearnHalfway trong LearnMode.jsx (masteryFlags === 1 && forgottenIds.has(...)) — kiểm tra thời điểm masteryFlags/forgottenIds được cập nhật có trễ 1 nhịp trình chiếu không.

B8. [Cần kiểm chứng] Prefetch Pha 3: hàng đợi nạp toàn bộ thẻ còn lại (có thể phình lớn, Pha 3 lùi hàng giờ với người nhiều bộ); cơ chế thẻ đóng băng quay lại Pha 3 chưa có test nào khẳng định. Cần test khẳng định hoặc sửa.

B9. [Trung bình — theo dõi] Nhánh 304 của ETag ở App.jsx return sớm, bỏ qua merge/upload lúc mount. Đã giảm rủi ro từ 01/11 nhờ startup flush hàng đợi offline (e844884); chưa ghi nhận mất dữ liệu thật. Đánh giá có cần xử lý dứt điểm không.

B10. [Nhẹ] Auth modal chưa nằm trong danh sách state chặn phím tắt Alt+I/Alt+N (chỉ còn DOM fallback); hằng DEMO_FOLDER_NAME phía backend vẫn "Thư mục Demo" trong khi frontend đã đổi "Mẫu" (hằng hiện không được dùng ở đâu khác — dọn đồng bộ).

B11. [Kiểm chứng] Test live ca "TEST BATCH 28": Batch Fill đã merge nhưng chưa ai chạy ca kiểm chứng 28 từ bằng đúng 1 cú bấm trên bản thật. Chạy và báo kết quả đủ/thiếu bao nhiêu từ.

B12. [Nội dung] Bộ test "Iggy PR9 verify" thiếu ví dụ: apple và cat chưa có câu ví dụ, book chỉ có cụm "old book" (app tự cảnh báo "Thiếu 2 ví dụ"). Bổ sung ví dụ cho đủ.

## PHẦN C — CHỈ THOẠI MỚI QUYẾT, ĐỪNG TỰ LÀM
- folder-default bị hồi sinh ở /data và /delta: thư mục mặc định bất tử (ghi spec + bỏ nút xoá UI) hay cho xoá hẳn?
- Ô lịch 31/10 hiện 0 từ (lịch sử do hàm ghi nhận cũ đã chết): backfill hay bỏ qua?
- Thêm nút "Đăng xuất tất cả thiết bị" hay giữ logout theo từng thiết bị?
- Bật X-Accel-Redirect trên production (code đã ở main, cờ đang tắt) — bước deploy riêng chờ duyệt.
- Staging gate: chờ Thoại chọn nhánh đầu tiên + quyết dùng Cloudflare Quick Tunnel hay không.
- Domain quizfast.app: Thoại tự đăng ký (GitHub Student Pack → Name.com).
- PWA F1: nhận push thật trên iPhone 15 / Galaxy A12 của Thoại — cần thiết bị thật, không làm thay được.
