# Báo cáo soi giao diện QuizFast — https://quizfast.nntz.tech

- **Ngày test:** 07/11/2026, 15:35–15:47 (Asia/Saigon)
- **Tài khoản:** `tester` (đăng nhập thành công, header hiện "Đang đăng nhập: Tester")
- **Môi trường:** desktop 1920px + 1 khung hẹp ~788px
- **Phạm vi:** landing công khai, modal đăng nhập/đăng ký (chỉ quan sát), bên trong app sau đăng nhập: Home/Thư viện, Flashcard + Focus, Quiz, Ghép thẻ, Chính tả, Trợ giúp, Cài đặt, form Tạo học phần, Danh sách từ vựng, Thông báo, Analytics
- **Không làm:** không đăng ký mới, không quên mật khẩu/OTP/email, không đổi cài đặt tài khoản, không xoá/tạo bộ (form Tạo chỉ mở rồi Hủy)
- **Giới hạn phải nói rõ:** khung mobile thật 390/375px **chưa verify được** (trình duyệt test không giả lập được bề rộng đó) — không được coi mobile là đã đạt. Ở khung ~788px đã thấy nav header biến mất mà không có nút hamburger.

## Kết luận chung

Landing nhìn bóng bẩy ở cái liếc đầu nhưng bị một con meme phá, thiếu cả phần chân trang và có link chết. Bên trong app tổng thể sạch, nhưng có vài lỗi NẶNG nhìn như web hỏng, trùng lặp rất nhiều và thiết kế thiếu nhất quán. Mức tổng thể: **dùng được nhưng visibly unfinished — chưa polished**.

## Top 3 đáng sửa trước

1. **Meme Popcat chạy khắp trang (L1)** — che tiêu đề, nút bấm, nội dung ở mọi màn hình, không có nút tắt.
2. **Hai màn hình "nhìn là thấy hỏng":** thẻ học phần bị sụp thành dải dọc trên Home (C1) và chế độ Focus của Flashcard — nút đè nhau, chữ bị ép (B1).
3. **Trùng lặp tràn lan (mục A):** một màn hình có tới 5+ lối tạo học phần, thư mục liệt kê 3 lần, cùng một thông tin hiện 2–5 lần. Một màn hình chỉ nên có: 1 lối tạo, 1 nút xuất, 1 nút quay lại, 1 bộ đếm, 1 khối tổng kết.

---

# A. LỖI TRÙNG LẶP / DƯ THỪA (nhóm ưu tiên 1)

**A1. [NẶNG] Home liệt kê cùng các thư mục 3 lần trên một màn hình.**
Sidebar có "Iggy PR9 test (1 bộ)", "Thư mục mặc định (8 bộ)"; khu chính lại có mục "Thư mục" với đúng 2 thẻ thư mục đó; bên dưới lại thêm một tiêu đề "Iggy PR9 test" riêng kèm bộ nút hành động riêng.
→ Giữ sidebar **hoặc** thẻ thư mục ở khu chính; bỏ lần lặp thứ ba.

**A2. [NẶNG] Hơn 5 lối tạo học phần trên cùng hệ màn hình.**
Header "Tạo mới" (+), khu chính "Tạo học phần mới", "Tạo bộ từ vựng (AI)", "Nhập link Quizlet/Excel"; trong menu đổi bộ lại có "Tạo bằng AI / + Tạo mới / Nhập Quizlet"; mục "Học tiếp" còn có "Tạo Flashcard mới". Tất cả cùng tạo/nhập một học phần.
→ Giữ **một** nút chính "Tạo mới" dạng menu; các lối còn lại bỏ hoặc gom vào menu đó.

**A3. [VỪA] Xuất / đổi tên / xoá thư mục bị nhân đôi: icon và chữ.**
Đầu thư mục có hàng icon-only (tải xuống / bút / thùng rác) ở góc phải; ngay bên dưới lại có nút chữ "Xuất thư mục (Excel)", "Đổi tên thư mục", "Xóa thư mục"; chỗ khác còn thêm "Xuất thư mục ra CSV/Excel".
→ Giữ bộ nút có chữ; bỏ hàng icon-only (nhỏ, không nhãn, khó hiểu).

**A4. [VỪA] "Đổi tên học phần" xuất hiện 2 lần** trong cùng một màn hình xem học phần (thẻ "Học tiếp" và đầu trang học phần). → Giữ 1.

**A5. [VỪA] Nút quay lại bị nhân bản.** Trong màn hình học phần có "Về Thư viện" + "Trang chủ" (sidebar) + logo header + "Về Flashcard"; riêng Ghép thẻ có nút "←" icon-only (dừng trận về sảnh) đứng cạnh chữ "Về Flashcard" — hai nút back gần như cùng việc.
→ Giữ 1 nút back có chữ rõ ràng; nút icon phải có nhãn.

**A6. [VỪA] Màn hình kết quả lặp lại xếp loại 3 lần.**
Quiz 100%: tiêu đề "Xuất sắc tuyệt đối! 🏆", câu văn "…với xếp loại Xuất sắc.", ô thống kê "Xếp loại / Xuất sắc"; thêm "Điểm số 100%" trùng nghĩa với "Số câu đúng 2/2". Quiz 0% cũng lặp kiểu này với "Cần cố gắng". Ghép thẻ: "Thời gian hoàn thành: 24.7s" và "Kỷ lục tốt nhất hiện tại: 24.7s" — lần chạy đầu nên hai số giống hệt nhau. Chính tả lặp "Độ chính xác 100%" với "2 / 2 từ chính xác ngay lần đầu".
→ Giữ ô thống kê; rút gọn câu văn tổng kết.

**A7. [VỪA] Điều khiển Flashcard trùng chức năng phát âm.**
Nút tròn "Bật tự động phát âm (Play)" + pill "Tự động phát âm" + pill "Rảnh tay" (tai nghe) — cả ba cùng bật/tắt tự phát âm. Nhóm loa/sao/sửa/cờ ở góc thẻ tồn tại 2 bản trong DOM (mặt trước/mặt sau); icon Trợ giúp/Cài đặt ở header tách rời với bánh răng cài đặt trong thẻ.
→ Giữ 1 công tắc tự phát âm duy nhất.

**A8. [VỪA] Bộ đếm trùng trong Focus + số "8" hiện 3 nơi.**
Màn hình Focus hiện "1 / 28" ở cả giữa-trên và giữa-dưới. Số tới hạn "8" hiện ở: badge chuông header, dòng "Hôm nay còn 8 bộ từ tới hạn", danh sách thông báo "8 mục", kèm "Ôn gộp tất cả từ đến hạn hôm nay (56 từ)".
→ Mỗi màn hình giữ 1 bộ đếm; số liệu tới hạn gom về 1 chỗ chính.

**A9. [VỪA] Hộp Trợ giúp tự lặp nội dung của chính nó.**
4 thẻ mode ở trên (Thẻ ghi nhớ 3D, Ghép thẻ, Trắc nghiệm, Chính tả) được viết lại nguyên văn thành danh sách chữ bên dưới (Flashcard / Ghép thẻ / Chính tả / Luyện thi) với mô tả y hệt.
→ Giữ thẻ; xoá danh sách viết lại.

**A10. [NHẸ] Nút đóng trùng trong các dialog.** Trợ giúp: X góc + "Đã hiểu"; Cài đặt: X + "Đóng" + "Lưu cài đặt"; Form tạo: X + "Hủy". → Giữ X + 1 nút hành động chính.

**A11. [NHẸ] Từ "Thư mục" / "Cài đặt" đóng nhiều vai.** "Thư mục" vừa là nút header, vừa là tiêu đề mục chính, vừa ở chân menu đổi bộ. Trong Cài đặt, tiêu đề dialog là "Cài đặt" mà bên trong lại có nút xanh "Cài đặt ứng dụng QuizFast / Cài đặt ngay".

---

# B. LỖI THIẾT KẾ (nhóm ưu tiên 2)

**B1. [NẶNG] Focus/Fullscreen của Flashcard: nút đè lên nhau.**
Pill "Sắp xếp thẻ ghi nhớ" bị nút tròn đỏ "Chưa thuộc" che/cắt; icon xáo trộn nằm một phần sau dấu ✓ xanh "Thuộc". Nút "Thoát" là vòng tròn nhỏ chật, chữ chạm mép. Cả hai nhãn "Chưa thuộc" và "Thuộc" đều ngả xanh dù một cái là ✗ đỏ, một cái ✓ xanh.
→ Thanh dưới phải là một hàng thật có khoảng cách, không đặt nút chồng tuyệt đối lên nhau.

**B2. [VỪA] Cụm icon header trong app chật và khó hiểu.** Một pill chứa 5–6 nút icon-only màu xám (dark mode, góp ý, thống kê, cài đặt, trợ giúp) + chuông (badge 8) + lửa streak chỉ là số trần "1" không có chữ "ngày". Không nhãn, kích thước/kiểu không đều.
→ Thêm nhãn hoặc tooltip, đồng bộ kích thước.

**B3. [VỪA] Kiểu nút không đồng bộ.** Cùng cấp bậc hành động mà có tới 4+ kiểu trên một màn hình: đỏ đặc ("Tạo mới", "Bắt đầu ghép thẻ"), trắng viền ("Về Thư viện", "Thẻ ghi nhớ"), pill viền xanh ("Sắp xếp thẻ ghi nhớ"), tròn xanh/đỏ ("Thuộc/Chưa thuộc"), cam nhỏ ("+ Ví dụ (1)"), xám disabled (hoàn tác), xanh gradient ("Ôn gộp tất cả…").

**B4. [VỪA] Chỗ thì trống mênh mông, chỗ thì bị ép.** Mặt thẻ Flashcard và thẻ Quiz/Chính tả rộng ~700px mà chỉ có 1 từ ở giữa, trắng mênh mông; ngược lại danh sách học phần và danh sách từ bị ép. Ghép thẻ: ~12 ô trắng lớn rồi một khoảng xám trống lớn bên dưới. Màn kết quả cũng căn giữa với khoảng trống lớn trên/dưới. Spacing giữa các màn hình không nhất quán.

**B5. [VỪA] Icon không nhất quán, nhiều icon quá nhỏ.** Loa/sao/bút/cờ trên thẻ là nút icon-only xám ~24px, khó bấm, không nhãn; cùng hành động nghe lại thì ở Quiz review là nút chữ "Nghe lại", ở Chính tả là vòng tròn đỏ phát sáng lớn. IPA trong Ghép thẻ chật, dấu gạch/trọng âm nhìn như bị cắt (/ˈdɛkeɪd/, /ˌɪgˈnɔr/).

**B6. [VỪA] Phân cấp thông tin (hierarchy) ồn.** Tên bộ "Iggy test 3010" vừa là nút dropdown ở header app, vừa là H1 ngay bên dưới. Tab mode đỏ-active nằm cùng hàng với pill xám "Về Thư viện" khác hệ.

**B7. [NHẸ] Màu nhấn lộn xộn trên cùng một thẻ.** Thẻ thư mục cùng lúc có dòng "Tác giả: / Tester" bị ngắt dòng, cảnh báo "⚠️ Thiếu 2 ví dụ" vàng nhạt, nút "+ Ví dụ (1)" cam — ba màu nhấn/cảnh báo khác nhau trên một thẻ.

---

# C. LỖI NẶNG / VỪA / NHẸ KHÁC BÊN TRONG APP

**C1. [NẶNG] Thẻ học phần trên Home bị sụp thành dải dọc.**
Ở "Gần đây" và trong "Thư mục mặc định", thẻ của "Iggy test 3010 / Iggy PR9 verify" co thành dải dọc ~30–200px: tiêu đề chỉ còn "I…", rồi "2 thẻ", "• Tác / giả: / Tester", "• 3 / từ / cần / ôn", "⚠️ Thiếu / 2 / ví / dụ", "+ Ví dụ (1)" — mỗi từ một dòng, nửa trái thẻ trắng trống. Các thẻ khác cùng lưới vẫn bình thường 2 cột; mở vào trong bộ đó thì bình thường → lỗi layout của lưới thẻ. Đây là lỗi "nhìn như web hỏng" rõ nhất bên trong app.

**C2. [NẶNG] Carousel "Học tiếp" bị cắt.** Thẻ minh hoạ bị mép phải cắt và thẻ kế tiếp ló vào; mũi tên ">" là vòng tròn trắng nhỏ đè lên thẻ. Dòng "Đã sắp xếp 0/3 thẻ" chữ xám rất nhỏ.

**C3. [VỪA] Dropdown đổi bộ cắt cụt tên bộ.** "Từ vựng Tiếng Anh Giao tiếp Hà…", "Từ vựng Tiếng Anh Giao tiếp Hàng ngày (…" — không phân biệt được các bộ với nhau. Chân dropdown còn chứa 3 nút tạo (xem A2).

**C4. [VỪA] Form Tạo học phần: bị che + cắt chữ + placeholder gây hiểu lầm.**
Menu tạo mở ra che mất đầu trang học phần ("Chia sẻ link / Xóa" và tab "Chính tả"). Ô thư mục hiện "Thư mục mặc định (8 học" — cụt, mất dấu đóng ngoặc. Nhãn form toàn chữ hoa (shouting). Các ô trống có placeholder là ví dụ thật nguyên văn ("/rɪˈzɪliənt/", "She showed a resilient spirit…") nhìn như Thẻ #1 đã được điền sẵn.

**C5. [VỪA] Bộ đếm form Tạo sai.** Tiêu đề ghi "DANH SÁCH THẺ (0)" trong khi bên dưới đang hiện rõ 1 thẻ trống "Thẻ #1".

**C6. [VỪA] Thanh tiến độ Quiz gây hiểu lầm + bộ chọn số câu vô lí.**
Ở "Câu 1/2" thanh đỏ đã đầy ~50% trước khi trả lời; "Câu 2/2" thì 100% trước khi trả lời — thanh này đo vị trí câu, không đo tiến độ đã làm. Bộ chọn số câu cho chọn "Tất cả (2) / 5 / 10 / 20 câu" khi bộ chỉ có đúng 2 câu.

**C7. [VỪA] Quiz đổi format giữa chừng + giải thích sai nội dung.**
Câu 1 là trắc nghiệm 4 lựa chọn, câu 2 đổi thành Đúng/Sai không báo trước. Sau khi trả lời chỉ có màu xanh/đỏ, không nhãn đúng/sai. Phần giải thích sai kiến thức: "đáp án là quả táo (= từ 'banana')" — quả táo là apple, không phải banana. Chữ trong phần ôn tập dính nhau: "👉quả táoĐịnh nghĩa trên là của từ 'apple'…" và "quả chuối(= từ 'banana')".

**C8. [VỪA] Hộp Trợ giúp dính chữ hàng loạt + sai thuật ngữ.**
Nguyên văn: "mở lại hộp thoại này bất cứ lúc nào bằng nút?ở thanh", "mộtngày ôn tiếp theo", "BấmThuộc→từ được đẩy…", "Gắn saocho từ khó…". Thuật ngữ ghi "IPU (Spaced Repetition)" — đúng phải là SRS. Nội dung dialog bị cắt ở cuối ("Chính tả … luyện tai và —"). Ô demo Chính tả trong Trợ giúp ngắt "e p h e m e r a l" rớt chữ "l" xuống dòng 2 một mình.

**C9. [VỪA] Panel Thông báo và dialog Cài đặt bị cắt.**
Nút "Đã đọc" ở góc panel Thông báo bị cắt thành "Đã đọ…" và lòi một nửa ra ngoài panel; panel cao hơn viewport nên mục dưới bị cắt. Dialog Cài đặt cũng cao hơn viewport: ô Xuất ở đáy bị footer che; ô chọn giọng hiện "🇺🇸 Bella (Nữ Mỹ - Điểm nhấn rõ, n…" bị cụt.

**C10. [VỪA] Danh sách từ vựng chỉ render 12 từ của bộ 28 từ.**
Các hàng đánh số "1/12" … "12/12", không thấy nút phân trang hay "tải thêm" — nhìn như bộ chỉ có 12 từ. Tìm kiếm hoạt động ("banana" → "1/2 kết quả") nhưng nhãn "1/2 kết quả" gây khó hiểu. Mỗi hàng từ có 5 nút icon nhỏ không nhãn (nghe, ví dụ, sửa, sao, xoá).

**C11. [NHẸ] Ghép thẻ:** đồng hồ bấm giờ (chính xác 0,1s, "0.6s") và "Đã ghép: 0 / 6" nằm ở hai pill tách rời; dòng mẹo chữ xám nhỏ ở đáy. Ở màn kỷ lục, vòng tròn cúp đè lên pill cam "🏆 KỶ LỤC MỚI ĐÃ ĐƯỢC THIẾT LẬP!" và chiếc cúp nhỏ bên trong pill gần như tàng hình trên nền cam.

**C12. [NHẸ] Mặt sau thẻ Flashcard quá trống:** chỉ có "quả táo" — một cụm ngắn giữa thẻ trắng lớn; tiếng Anh/IPA/loại từ biến mất ở mặt sau. Chính tả hiện nghĩa tiếng Việt chữ to đậm ngay trên thẻ nên gần như lộ đáp án; nút loa đỏ lớn chiếm ưu thế thị giác.

**C13. [NHẸ] Trạng thái rỗng nói sai thực tế + chi tiết lặt vặt.** Một thư mục sidebar ghi có 1 bộ nhưng khu chính báo "Chưa có học phần nào trong thư mục này. / Hãy tạo học phần mới để bắt đầu." Chú giải lịch Analytics "Ít / Nhiều" chỉ có 3 ô xanh không có thang số; chữ "Thành / thạo" ngắt 2 dòng; dòng "Hôm nay: 5 từ" ở mép dưới dialog bị cắt một phần.

---

# D. LANDING CÔNG KHAI (/) — DESKTOP

**L1. [NẶNG] Meme Popcat chạy khắp trang, che nội dung, không có nút tắt.**
Nút/meme "Popcat meme POP! 🐱 / Bấm Popcat meme xả stress!" là ảnh mèo độ phân giải thấp di chuyển khắp trang, đã quan sát thấy che: tiêu đề "Khác biệt hoàn toàn so với các cách học …cũ", nút "Vào chơi Ghép thẻ →" (chỉ còn "…ời Ghép thẻ"), "Nhập link học ngay →", tiêu đề "Vào là học ngay — Đầy đủ 4 phương pháp", đoạn hero về phát âm AI, và cả danh sách checklist. Có lúc meme nằm nửa ngoài màn hình, bị cắt ở mép trái/phải; nó còn nổi lên trên cả nền mờ của modal đăng nhập. Meme này lạc tông với một sản phẩm học tập.

**L2. [NẶNG] Landing kết thúc cụt: không footer, thiếu các mục đã hứa.**
Trang kết thúc ở banner Quizlet "Nhập link học ngay", phía dưới là ~150–200px nền lưới hồng trống rồi hết trang. Không footer/bản quyền/liên hệ/điều khoản. Mục "Bộ từ mẫu" trên nav trỏ tới #decks và #pricing — cả hai không tồn tại trên trang (link chết).
→ Hoặc bỏ link chết, hoặc dựng các mục đó.

**L3. [VỪA] Checklist ở hero gần như tàng hình ở lần hiện đầu tiên.** Dòng "✓ Giọng đọc bản xứ chuẩn US/UK", "✓ Quản lý Thư mục & Tự lưu tiến độ", "✓ Nhập 1 chạm Quizlet, Excel, ChatGPT", "✓ 4 chế độ: Flashcard…" ban đầu xám rất nhạt trên nền trắng (hiệu ứng fade-in), sau mới đậm dần — ấn tượng đầu tiên là washed-out, tương phản kém.

**L4. [VỪA] Thẻ demo ở hero tự thay số liệu.** Pill góc phải hiện "🔊 Phát âm …" bị cắt thành dấu ba chấm. Tiến độ trong thẻ demo tự đổi không do người dùng: "14 / 20 thẻ, 🔥 7 ngày" lúc mới tải, sau thành "15 / 20 thẻ, 🔥 8 ngày"; từ cũng tự xoay persist → ephemeral → resilience. Demo tự "sống" làm số liệu trông không đáng tin.

**L5. [VỪA] Bảng so sánh quá hẹp ngay ở 1920px.** Các ô ngắt giữa cụm: "Lưu tiến độ & Thư / mục", "— Danh sách đơn / giản", "— Nhanh quên sau 1 / tuần", "— Gõ tay từng từ". Tiêu đề "Khác biệt hoàn toàn so với các cách học cũ" rớt chữ "cũ" xuống dòng 2 một mình.

**L6. [NHẸ] Quá nhiều khoảng trống.** Các dải trống ~150–250px giữa các section và một vùng lưới hồng rất lớn sau thẻ "TRẢI NGHIỆM NHANH" — trang trông thưa/chưa hoàn thiện. Demo Chính tả ở "Luyện Nghe" hiện "e p h e m e r a l |" cách nhau từng chữ, dễ hiểu lầm khoảng trắng là một phần của chính tả.

**L7. [NHẸ] Viết hoa la hét, không nhất quán.** Nhãn eyebrow toàn chữ hoa: "QUẢN LÝ FOLDER-FIRST", "PHÁT ÂM CHUẨN BẢN XỨ", "TỰ ĐỘNG LÀM GIÀU THẺ"; lẫn với "Lật Thẻ & Ghi Nhớ Sâu", "Ghép Thẻ Phản Xạ", "Nghe & Chính Tả". "Thẻ ghi nhớ 3D" thực chất là thẻ lật 2D.

**L8. [NHẸ] Lời hứa thiếu căn cứ trên trang.** "Phát âm AI ngay trên máy, chạy offline, phản hồi gần như tức thì… giọng đọc bản xứ US/UK cùng 3 sắc thái cảm xúc", "1 chạm từ Quizlet, Excel, ChatGPT kèm IPA & ví dụ song ngữ", "Thuật toán SRS thông minh + Thông báo đẩy Web Push trên iPhone & Android" — không có bằng chứng/minh hoạ kiểm chứng nào kèm theo.

**L9. [VỪA] Hứa "vào là học ngay" nhưng mọi nút Trải nghiệm đều mở form Đăng ký.** Phần giới thiệu nói "Không còn các bộ từ mẫu xa lạ. Trực tiếp làm quen với 4 công cụ…" nhưng không có bộ mẫu nào, và mọi nút "Trải nghiệm Flashcard / Ghép thẻ / …" đều mở modal Đăng ký thay vì demo. Banner Quizlet cũng mặc định người xem đã có tài khoản: "hệ thống tự động đồng bộ sang tài khoản của bạn".

---

# E. ĐĂNG NHẬP / ĐĂNG KÝ + LẦN ĐẦU VÀO APP

**E1. [VỪA] Placeholder nhìn như đã điền sẵn.** Ô tên đăng nhập hiện chữ xám "nguyenvana", ô mật khẩu hiện "••••••••" — không phân biệt được với giá trị thật đã nhập (kiểm tra phần tử: đó là placeholder, không phải value). Không có nút mắt hiện mật khẩu. Nút submit ghi "Vào học ngay →" (đăng nhập) / "Tạo tài khoản →" (đăng ký) — trùng cách gọi với CTA ở hero, dễ nhầm.

**E2. [VỪA] Đăng ký thiếu các trường cơ bản nhưng vẫn có "Quên mật khẩu?".** Form đăng ký không có email, không nhập lại mật khẩu, không quy tắc/độ mạnh mật khẩu, không ô đồng ý điều khoản — trong khi màn đăng nhập có "Quên mật khẩu?" mà không có email để khôi phục. Modal có lúc mở mặc định ở tab Đăng ký thay vì Đăng nhập. Nút X đóng chỉ ~20px, không nhãn.

**E3. [VỪA] Vừa đăng nhập xong bị 3 modal xếp hàng chặn trước Home:** chọn giọng đọc ("Bắt đầu học ngay") → mục tiêu học hằng ngày ("Để sau, tôi muốn tự chọn học phần") → "Trợ giúp nhanh" ("Đã hiểu"). Onboarding dồn dập trước khi người dùng thấy được app.

**E4. [VỪA — khung hẹp ~788px] Nav header biến mất không có hamburger.** Ở bề rộng ~788px, các mục "Phương pháp / So sánh / Bộ từ mẫu" biến mất khỏi header mà không có nút menu thay thế — mất hẳn điều hướng ở khung đó. Hero và CTA xếp dọc lại bình thường.

---

# F. ĐÃ KIỂM TRA NHƯNG KHÔNG TÁI HIỆN

- **Tiêu đề màn hình kết quả tàng hình:** đã kiểm tra ở mức 100% và 0% trên cả 4 mode (Flashcard "🎉 Xuất sắc! Bạn đã học xong lượt này!", Quiz "Xuất sắc tuyệt đối! 🏆", Ghép thẻ "Xong ván 1/5!", Chính tả "Chúc mừng! Bạn đã hoàn thành bài chính tả", 0%: "Cần ôn tập thêm! 💪"), cả Light và Dark mode — tất cả đều đọc rõ. **Không thấy tiêu đề tàng hình hoàn toàn** trên các đường đã đi. Điểm gần nhất: chiếc cúp nhỏ gần tàng hình trên pill cam của Ghép thẻ (C11), checklist nhạt lúc mới tải ở landing (L3), và lỗi đếm của form Tạo (C5).
- Desktop: không thấy tràn ngang (horizontal overflow).

# G. KHU VỰC NHÌN ỔN (để đối chứng)

- Header app sau đăng nhập dính (sticky) và nhất quán.
- Tab 4 mode (Thẻ ghi nhớ / Trắc nghiệm / Ghép thẻ / Chính tả) rõ ràng, tab đang chọn không thể nhầm.
- Mặt trước thẻ Flashcard hiện từ + IPA + loại từ rõ (apple /ˈæpəl/ (n.)).
- Phản hồi đúng của Chính tả rõ ràng: xanh lá "Chính xác xuất sắc! 🎉" kèm IPA và ví dụ; đáp án đúng của Quiz chuyển xanh không mơ hồ.
- Ghép thẻ: ghép đúng thì cặp biến mất gọn; Dark Mode đảo màu màn kết quả đúng (chữ trắng trên nền tối).
- Tìm kiếm trong Danh sách từ vựng lọc tức thì; layout 3 cột của form Tạo và nút "Thêm thẻ mới" dễ hiểu (dù có C4/C5).

---

*Báo cáo bởi Iggy (tester thường trực) — chỉ quan sát và ghi nhận, không sửa code. Việc sửa do Thoại quyết định thứ tự.*
