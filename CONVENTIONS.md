# CONVENTIONS.md — Coding Standards, Design Tokens & Quality Gates

> Quy chuẩn lập trình, hệ thống token giao diện và quy trình kiểm thử bắt buộc cho dự án.

---

## 1. Design System Tokens (Quizlet Dark Theme)

Toàn bộ styles tuân thủ Vanilla CSS trong `frontend/src/index.css` sử dụng CSS variables chuẩn giao diện Quizlet:

| Biến CSS | Giá trị | Mô tả công dụng |
|---|---|---|
| `--bg-main` | `#0a092d` | Nền chính của toàn trang (Deep Navy) |
| `--bg-card` | `#2e3856` | Nền thẻ flashcard, modal, thanh tìm kiếm |
| `--bg-card-hover` | `#3c476d` | Hiệu ứng hover cho thẻ và hàng danh sách từ |
| `--bg-header` | `#121440` | Nền thanh header cố định phía trên |
| `--accent-primary` | `#4255ff` | Màu xanh chủ đạo của Quizlet (Buttons, Active states) |
| `--accent-hover` | `#3544d4` | Màu hover của nút bấm chính |
| `--accent-star` | `#ffcd1f` | Màu vàng đánh dấu sao (Favorite/Starred term) |
| `--text-primary` | `#f6f7fb` | Chữ chính trên nền tối |
| `--text-secondary` | `#939bb4` | Chữ phụ, nhãn hướng dẫn, phím tắt, ngữ cảnh |
| `--border-subtle` | `#282e3e` | Đường viền ngăn cách card, thanh phím tắt |
| `--radius-sm` | `8px` | Bo góc nút nhỏ, badge |
| `--radius-md` | `12px` | Bo góc hộp thoại, thanh điều khiển |
| `--radius-lg` | `16px` | Bo góc thẻ Flashcard chính |

---

## 2. Coding Guidelines

### 2.1. Python (Backend)
- Định dạng theo PEP8 chuẩn mực, khai báo rõ ràng type hints cho các tham số hàm và Pydantic models.
- Mọi thao tác I/O blocking (như đọc mạng qua `urllib` hoặc ghi file disk cache) phải bọc trong `asyncio.to_thread()`.
- Error handling: Trả về HTTP status code chính xác (400 Bad Request cho input lỗi, 404 Not Found, 500 cho upstream API error).

### 2.2. React / JavaScript (Frontend)
- Sử dụng Functional Components và React Hooks (`useState`, `useEffect`, `useCallback`, `useRef`).
- Không cài đặt thêm thư viện CSS utility nặng như Tailwind; dùng Vanilla CSS biến thể semantic đã định nghĩa trong `index.css`.
- Tránh escape lỗi trong JSX: Tuyệt đối không gõ trực tiếp chuỗi ký tự `->` trong JSX text node vì esbuild sẽ phân tích cú pháp sai; dùng `→` hoặc `&gt;`.
- Luôn kiểm tra text rỗng hoặc undefined trước khi parse term hoặc gọi audio.

---

## 3. Git Commit Conventions

Dự án áp dụng quy chuẩn **Conventional Commits**:
- `feat`: Tính năng mới (ví dụ: `feat: smart POS detection and sentence line-breaking`)
- `fix`: Sửa lỗi (ví dụ: `fix: bypass quizlet cloudflare with mobile user agent`)
- `docs`: Thêm hoặc cập nhật tài liệu (`docs: add LESSONS.md and AGENTS.md`)
- `test`: Thêm hoặc cập nhật bài test (`test: add e2e playwright verification`)
- `refactor`: Tái cấu trúc mã nguồn không thay đổi chức năng
- `style`: Định dạng code, căn lề, sửa CSS giao diện

---

## 4. Quality Gates & Test Suite

Trước khi commit bất kỳ thay đổi nào, BẮT BUỘC chạy các lệnh kiểm tra sau để đảm bảo không làm gãy hệ thống:

```bash
# 1. Chạy Backend Unit Tests (TTS, Scraper, Cache)
backend/venv/bin/pytest backend/tests -v

# 2. Chạy Frontend Build Check
npm run build --prefix frontend

# 3. Kiểm tra định dạng và code sạch
git status
```
