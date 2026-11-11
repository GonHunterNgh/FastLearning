# QuizFast Extension — Tra từ & Lưu từ

Bôi đen từ tiếng Anh ở bất kỳ trang web nào → bấm **Ctrl** → popup hiện IPA, nghĩa Việt, đồng nghĩa → bấm **+ Thêm vào QuizFast** để lưu thẳng vào bộ từ của bạn.

> Trạng thái: **v1.2.0**. Tra từ bằng dictionaryapi.dev (IPA/loại từ/định nghĩa/đồng nghĩa/MP3 + tự về từ gốc với từ biến thể), nghĩa Việt + dịch câu bằng MyMemory, có cache theo từ. Kết nối tài khoản bằng **mã kết nối 8 ký tự (chữ + số, sống 60 giây)** — mở trang Tuỳ chọn → Tạo mã kết nối → bấm link tự điền mã trên web QuizFast → xác nhận; kết nối 1 lần là dùng mãi, không đăng nhập, không mật khẩu. Nút lưu POST về `POST /api/extension/cards` — từ vào bộ “Từ vựng từ web” của chính bạn.

## Cài thử (Load unpacked)

1. Mở Chrome → `chrome://extensions`
2. Bật **Developer mode** (góc phải trên)
3. Bấm **Load unpacked** → chọn thư mục `quizfast-extension` này
4. Mở một bài báo tiếng Anh, bôi đen 1 từ, bấm **Ctrl**

## Cấu trúc

```
manifest.json       — cấu hình MV3, quyền tối thiểu (chỉ storage + 3 host API)
src/content.js      — bắt bôi đen + Ctrl, vẽ popup (Shadow DOM)
src/background.js   — service worker: tra cứu / lưu từ / tắt theo trang
src/popup.html/js   — popup khi bấm icon extension
src/options.html/js — kết nối tài khoản bằng mã kết nối + quản lý trang đã tắt
icons/              — icon chữ Q 16/32/48/128
```

Plan đầy đủ: `~/workspace/goals/quizfast-bug-fixes/files/plan-extension-quizfast-v1-2026-11-11.md`
