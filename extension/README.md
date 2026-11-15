# QuizFast — Tra từ & Lưu từ (extension)

Bôi đen từ tiếng Anh trên bất kỳ trang web nào (kể cả trong file PDF) để tra nhanh IPA/nghĩa tiếng Việt và lưu thẳng vào bộ từ QuizFast của bạn.

> Trạng thái: **v1.6.1**. Tra từ không cần đăng nhập; kết nối tài khoản để lưu. Mặc định lưu một chạm vào bộ **import** trong thư mục **import từ extension**. Hiển thị đủ ba bộ mẫu của tài khoản, số từ thêm hôm nay và số thẻ import còn lưu. Có nút **Ôn bộ vừa lưu** và **Hôm nay ôn gì?**. Khi nguồn từ điển gián đoạn, vẫn thử dịch nghĩa và báo rõ nếu chưa có phiên âm.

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

## Quyền riêng tư & Bảo mật

- **Quyền hạn tối thiểu (Manifest V3):** Extension chỉ yêu cầu `storage`, `contextMenus`, `notifications`. Quyền truy cập mạng giới hạn ở các nguồn từ điển/dịch công khai và máy chủ chính thức `https://quizfast.nntz.tech/*`. Đã loại bỏ hoàn toàn quyền `cookies`, `tabs`, `scripting` và các origin phát triển nội bộ khỏi manifest công khai.
- **Bảo mật phiên đăng nhập:** Extension chỉ chấp nhận và lưu trữ token chuyên biệt dành riêng cho extension (`purpose: "extension"`, hết hạn 90 ngày) cấp qua pairing/quick-token từ máy chủ. Extension không bao giờ lưu trữ token web đầy đủ (`qfDetectedWebToken`/`qfToken` dạng web token) vào bộ nhớ cục bộ, không sao chép cookie mirror (và tự động xóa cookie cũ khi chạy trên trang).
- **Xác thực thông điệp & cách ly ngữ cảnh:** Mọi hành động nhạy cảm trong extension đều kiểm tra định danh sender (`chrome.runtime.id`), URL nội bộ extension và chỉ chấp nhận đồng bộ tài khoản từ trang chính thức ở top frame. Ngắt kết nối trên web tự động thu dọn phiên kết nối tương ứng trong extension.
- **Âm thanh đa tầng & giới hạn dịch vụ:** Sử dụng chuỗi phát âm 3 tầng: MP3 từ điển chuẩn -> Google TTS -> Web Speech API (giọng đọc trình duyệt). Trong đó Google TTS tầng 2 là giải pháp best-effort không có cam kết SLA; extension tự động ghi nhận số lượt lỗi cục bộ (không kèm bất kỳ thông tin từ ngữ, URL hay token nào) và tự động rơi về Web Speech API nếu bị gián đoạn. Không sử dụng các API trả phí.
- Extension không thu thập lịch sử duyệt web hay dữ liệu cá nhân ngoài các từ bạn chọn lưu.

## Giới hạn hiện tại

- Trong trình xem PDF mặc định của Chrome, thẻ nổi (bôi đen + Ctrl) không hiện được — hãy dùng chuột phải → **Tra & lưu vào QuizFast** (giới hạn chung của Chrome với mọi extension).
- Chỉ lưu từng từ đơn (chưa lưu cả cụm từ/câu).
- Trang nội bộ của trình duyệt (chrome://, trang cửa hàng extension) không extension nào hoạt động được.
