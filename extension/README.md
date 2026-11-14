# QuizFast — Tra từ & Lưu từ (extension)

Bôi đen từ tiếng Anh trên bất kỳ trang web nào (kể cả trong file PDF) để tra nhanh IPA/nghĩa tiếng Việt và lưu thẳng vào bộ từ QuizFast của bạn.

> Trạng thái: **v1.6.0**. Tra từ không cần đăng nhập; kết nối tài khoản để lưu. Mặc định lưu một chạm vào bộ **import** trong thư mục **import từ extension**. Hiển thị đủ ba bộ mẫu của tài khoản, số từ thêm hôm nay và số thẻ import còn lưu. Có nút **Ôn bộ vừa lưu** và **Hôm nay ôn gì?**. Khi nguồn từ điển gián đoạn, vẫn thử dịch nghĩa và báo rõ nếu chưa có phiên âm.

## Cách dùng

1. Cài extension (mục dưới).
2. Tra ngay trong popup hoặc bôi đen từ trên trang rồi bấm **Ctrl / Cmd**. Bấm nút nghe khi cần phát âm.
3. Để lưu: đăng nhập QuizFast trên web, bấm **Kết nối QuizFast**, rồi **Lưu vào import**. Thư mục và bộ mặc định được tạo khi lưu lần đầu. Hết phiên chỉ cần kết nối lại; kết quả tra vẫn giữ nguyên.
4. Chọn **Đổi nơi lưu** nếu muốn dùng bộ khác. Lựa chọn được nhớ riêng theo tài khoản. Bộ “Từ vựng từ web” cũ vẫn giữ nguyên.
5. Lưu xong bấm **Ôn bộ vừa lưu** hoặc **Hôm nay ôn gì?**. Hai nút mở tab web mới, không thay phiên học đang mở.
6. **Hôm nay thêm** đếm thẻ mới lưu thành công trong ngày Việt Nam; **Đang lưu** đếm thẻ import còn tồn tại trên tài khoản. Trùng trong cùng bộ không cộng thêm. Số liệu bắt đầu từ bản 1.6; không ước tính thẻ cũ.

Khi cập nhật extension: giải nén gói mới, tải lại tiện ích trong trang quản lý và tải lại các tab đang đọc. Backend và web cần cập nhật cùng bản 1.6 để có thư viện mẫu, thống kê và điều hướng mới.

## Cài đặt

- Tải gói extension tại https://quizfast.nntz.tech/extension/ (đăng nhập QuizFast trước).
- Giải nén, vào `chrome://extensions` (hoặc `edge://extensions`), bật **Chế độ nhà phát triển (Developer mode)**, bấm **Tải tiện ích đã giải nén (Load unpacked)** và chọn thư mục vừa giải nén.

## Quyền riêng tư

- Extension chỉ gửi **từ bạn chọn lưu** (kèm IPA, nghĩa, ví dụ) về máy chủ QuizFast, gắn với tài khoản của bạn.
- Phiên kết nối là token riêng cho extension (hết hạn sau 90 ngày), không phải mật khẩu của bạn. Ngắt kết nối bất cứ lúc nào trong popup hoặc trang Tuỳ chọn.
- Extension không thu thập lịch sử duyệt web.

## Giới hạn hiện tại

- Trong trình xem PDF mặc định của Chrome, thẻ nổi (bôi đen + Ctrl) không hiện được — hãy dùng chuột phải → **Tra & lưu vào QuizFast** (giới hạn chung của Chrome với mọi extension).
- Chỉ lưu từng từ đơn (chưa lưu cả cụm từ/câu).
- Trang nội bộ của trình duyệt (chrome://, trang cửa hàng extension) không extension nào hoạt động được.
