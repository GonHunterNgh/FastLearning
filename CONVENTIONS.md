# CONVENTIONS.md — Coding Standards, Design Tokens & Quality Gates

> Quy chuẩn lập trình, hệ thống token giao diện và quy trình kiểm thử bắt buộc cho dự án QuizFast (FastLearning).

---

## 1. Design System Tokens (Light Theme Mặc Định & Dark Theme)

Toàn bộ styles tuân thủ Vanilla CSS bắt đầu từ manifest có thứ tự `frontend/src/index.css`, `@import` 11 partial CSS dưới `frontend/src/styles/` (giữ nguyên thứ tự cascade, tối đa 1.000 dòng/partial) và sử dụng CSS variables chuẩn giao diện Quizlet, hỗ trợ chuyển đổi giao diện mượt mà qua thuộc tính `data-theme`:
Mức `!important` được khóa bằng ratchet multiset PostCSS trong `frontend/scripts/important-baseline.json` (không tăng quá baseline cho từng block).

| Biến CSS | Light Theme (Mặc định) | Dark Theme (`:root`) | Mô tả công dụng |
|---|---|---|---|
| `--bg-main` / `--bg-primary` | `#f6f7f9` | `#0a092d` | Nền chính của toàn trang |
| `--bg-secondary` | `#ffffff` | `#131738` | Nền thứ cấp cho header và thanh công cụ |
| `--bg-card` | `#ffffff` | `#2e3856` | Nền thẻ flashcard, modal, ô tìm kiếm |
| `--bg-card-hover` | `#fafbfc` | `#374266` | Hiệu ứng hover cho thẻ và hàng danh sách từ |
| `--accent-primary` / `--accent-blue` | `#c0392b` / `#4255ff` | `#4255ff` | Màu nhấn chủ đạo (Buttons, Active states) |
| `--accent-star` | `#b7791f` | `#ffcd1f` | Màu vàng đánh dấu sao (Favorite/Starred term) |
| `--accent-green` | `#1e8449` | `#23b26d` | Màu trạng thái hoàn thành / Đúng |
| `--accent-red` | `#c0392b` | `#ff5263` | Màu trạng thái Chưa thuộc / Sai |
| `--text-primary` | `#1a2a3a` | `#ffffff` | Chữ chính (độ tương phản cao) |
| `--text-secondary` | `#5b6474` | `#939bb4` | Chữ phụ, nhãn hướng dẫn, phím tắt, ngữ cảnh |
| `--border-color` | `#e3e6ea` | `#394467` | Đường viền ngăn cách card, thanh phím tắt |
| `--radius-sm` | `6px` | `6px` | Bo góc nút nhỏ, badge |
| `--radius-md` | `10px` | `10px` | Bo góc hộp thoại, thanh điều khiển |
| `--radius-lg` | `16px` | `16px` | Bo góc thẻ Flashcard chính |

---

## 2. Coding Guidelines

### 2.1. Python (Backend)
- Định dạng theo PEP8 chuẩn mực, khai báo rõ ràng type hints cho các tham số hàm và Pydantic models.
- Mọi thao tác I/O blocking (như đọc mạng qua `urllib` hoặc ghi file disk cache) phải bọc trong `asyncio.to_thread()`.
- Error handling: Trả về HTTP status code chính xác (400 Bad Request cho input lỗi, 403 Forbidden, 404 Not Found, 500 cho upstream API error).
- Bảo mật: Luôn kiểm tra quyền truy cập (RBAC), kiểm tra host chống SSRF và khử ký tự HTML `html.escape` chống XSS.

### 2.2. React / JavaScript (Frontend)
- Sử dụng Functional Components và React Hooks (`useState`, `useEffect`, `useCallback`, `useRef`).
- Không cài đặt thêm thư viện CSS utility nặng như Tailwind; dùng Vanilla CSS biến thể semantic chia theo `frontend/src/styles/` và `@import` qua `frontend/src/index.css`.
- Mô-đun hóa UI & Logic:
  - Các tab và modal của trang quản trị tách vào `frontend/src/components/admin/` (được điều phối bởi `AdminWorkspace.jsx`).
  - Các custom hooks tách từ `App.jsx` đặt trong `frontend/src/hooks/` dưới dạng `.js` thuần (không JSX/CSS), dùng relative import có đuôi `.js` rõ ràng để import trực tiếp được trong Node ESM.
  - Các source-based test đọc CSS hoặc module graph thông qua helper `frontend/tests/helpers/readSource.js` (`readCssWithImports`, `readModuleGraph`, `readOwnedSource`).
- Giới hạn kích thước file (`frontend/scripts/check-file-sizes.mjs`): file mới thường tối đa 500 dòng; partial trong `src/styles/` tối đa 1.000 dòng; không để orphan JS/CSS trong `src/`.
- Tránh escape lỗi trong JSX: Tuyệt đối không gõ trực tiếp chuỗi ký tự `->` trong JSX text node vì esbuild sẽ phân tích cú pháp sai; dùng `→` hoặc `&gt;`.
- Luôn kiểm tra text rỗng hoặc undefined trước khi parse term hoặc gọi audio.
- Mobile Touch: Luôn dùng `touch-action: pan-y`, gắn non-passive touchmove listener để khóa cuộn ngang, và chặn lan truyền `e.stopPropagation()` trên cả click lẫn touchstart.

---

## 3. Git Commit Conventions

Dự án áp dụng quy chuẩn **Conventional Commits**:
- `feat`: Tính năng mới (ví dụ: `feat: add folder-first architecture and safe deletion`)
- `fix`: Sửa lỗi (ví dụ: `fix: jwt token revocation and ssrf host validation`)
- `docs`: Thêm hoặc cập nhật tài liệu (`docs: update LESSONS.md, AGENTS.md, MODULES.md`)
- `test`: Thêm hoặc cập nhật bài test (`test: add admin kick guard and unit tests`)
- `refactor`: Tái cấu trúc mã nguồn không thay đổi chức năng
- `style`: Định dạng code, căn lề, sửa CSS giao diện

---

## 4. Quality Gates & Test Suite

Trước khi commit bất kỳ thay đổi nào, BẮT BUỘC chạy các lệnh kiểm tra sau để đảm bảo không làm gãy hệ thống:

```bash
# 0. Chạy toàn bộ Quality Gate hợp nhất (AST scope check, file-size/!important ratchet, FE tests, Vite build, BE pytest)
./tools/quality_gate.sh

# Hoặc chạy từng phần độc lập:
# 1. Kiểm tra kích thước file, orphan & PostCSS !important ratchet
node frontend/scripts/check-file-sizes.mjs

# 2. Chạy Backend Scoped / Unit Tests
backend/venv/bin/pytest backend/tests -v

# 3. Chạy Frontend Unit Tests
node --test frontend/tests/*.test.js

# 4. Chạy Frontend Build Check
npm run build --prefix frontend

# 5. Kiểm tra định dạng và code sạch
git status
```
