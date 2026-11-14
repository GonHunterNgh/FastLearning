# QuizFast — Tra từ & Lưu từ (extension)

Bôi đen từ tiếng Anh trên bất kỳ trang web nào (kể cả trong file PDF) để tra nhanh IPA/nghĩa tiếng Việt và lưu thẳng vào bộ từ QuizFast của bạn.

> Trạng thái: **v1.5.0**. Tra từ bằng dictionaryapi.dev (IPA/loại từ/định nghĩa/đồng nghĩa + tự về từ gốc với từ biến thể), nghĩa Việt + dịch câu bằng MyMemory, có cache theo từ. Kết nối tài khoản **1 chạm ngay trong popup** — tự phát hiện phiên đăng nhập QuizFast từ tab đang mở/cookie, không mở tab mới, không cần nhập mã. Phát âm đa tầng (MP3 từ điển → Google TTS → Web Speech API). Tra từ nhanh, nghe phát âm và quản lý bộ từ ngay trong ô popup. Lưu từ qua `POST /api/extension/cards`, vào đúng bộ từ người dùng đã chọn.

## Cách dùng

1. Cài extension (mục dưới).
2. Đăng nhập QuizFast trên web, rồi bấm icon QuizFast trên thanh công cụ → bấm **Kết nối QuizFast**. Extension tự phát hiện tài khoản trong 1 chạm — kết nối 1 lần, dùng mãi, không cần mật khẩu.
3. Trong popup, chọn **bộ từ sẽ lưu vào**: thấy mọi bộ từ + số thẻ; bấm **＋ Bộ mới** để tạo bộ mới (đặt tên + chọn thư mục) ngay tại chỗ. Có thể tra từ nhanh và nghe phát âm ngay trong popup.
4. Khi đọc web: bôi đen 1 từ tiếng Anh rồi bấm **Ctrl** → thẻ tra từ hiện ra → bấm **+ Thêm vào QuizFast**. Hoặc **chuột phải → Tra & lưu vào QuizFast** để tra và lưu luôn 1 chạm (chạy được cả trong trình xem PDF của Chrome).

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
