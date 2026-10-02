# BẢN KẾ HOẠCH BẮT LỖI, BẢO MẬT & NÂNG CẤP TÍNH NĂNG TOÀN DIỆN (SYSTEM HARDENING & FEATURE EXPANSION PLAN)

> **Chiến lược Git theo chỉ thị của User**:
> - **Track A (Sửa lỗi, bảo mật, dọn dẹp)**: Thực thi ngay, kiểm thử toàn diện, đưa lên nhánh `develop` rồi merge lên `main`.
> - **Track B (Tính năng mới: Quiz, Luyện nghe rảnh tay, Analytics, Share link, PWA Offline)**: Phát triển và kiểm thử, đưa lên nhánh `test`.
> - **Quy tắc bảo mật riêng tư**: Loại bỏ hoàn toàn tính năng Bảng xếp hạng công khai (Leaderboard) để bảo vệ 100% dữ liệu học viên.

---

## 📌 BẢNG THEO DÕI CÁC HẠNG MỤC CẦN TRIỂN KHAI

### 🛡️ TRACK A: SỬA LỖI & DỌN DẸP CODE (develop -> main)

| STT | Trạng thái | Hạng mục | Files tác động | Mô tả chi tiết |
|---|---|---|---|---|
| A1 | ⏳ Đang chờ | **Vá lỗi Zombie Sets / Folders & Data Sync** | `backend/routes/sync_routes.py`, `frontend/src/App.jsx` | Thêm logic DELETE các set/folder bị xóa trên server; bỏ ép buộc tự hồi sinh `DEFAULT_GUEST_SETS`. |
| A2 | ⏳ Đang chờ | **Xóa Bảng Xếp Hạng & Bảo mật Học Viên** | `frontend/src/components/LeaderboardWidget.jsx` (xóa), `backend/routes/sync_routes.py`, `backend/main.py`, `backend/auth.py`, `backend/routes/push_routes.py` | Xóa `LeaderboardWidget` & endpoint `/api/sync/leaderboard`; thắt chặt CORS origins; cảnh báo JWT secret mặc định; sửa deprecation `datetime.utcnow()`. |
| A3 | ⏳ Đang chờ | **Dọn rác 4 Component mồ côi & Tách Admin Tabs** | Xóa: `FlashcardViewer.jsx`, `SRSMode.jsx`, `TestMode.jsx`, `MobileBottomNav.jsx`. Tách tabs dùng chung giữa `AdminWorkspace` & `AdminModal`. | Xóa sạch mã nguồn thừa sau refactor; giảm trùng lặp 95% giữa 2 file Admin. |
| A4 | ⏳ Đang chờ | **Cấu hình tách biệt Pytest Unit vs Playwright** | `pytest.ini`, `backend/tests/` | Thêm config pytest loại bỏ tự động quét các file browser tests khi chạy `pytest` mặc định. |
| A5 | ⏳ Đang chờ | **Verification Gate A & Merge lên Main** | Git branch: `develop` & `main` | Chạy 100% backend unit tests + frontend tests + frontend build. Merge sang `develop` rồi merge lên `main`. |

---

### 🚀 TRACK B: TÍNH NĂNG MỚI (Nhánh test)

| STT | Trạng thái | Hạng mục | Files tác động | Mô tả chi tiết |
|---|---|---|---|---|
| B1 | ⏳ Đang chờ | **Chế độ Làm bài kiểm tra (Quiz Mode)** | `frontend/src/services/quizEngine.js`, `frontend/src/components/QuizMode.jsx`, `ModeNavigation.jsx` | Trắc nghiệm 4 đáp án, Đúng/Sai, Điền từ ngữ cảnh, tính điểm %, xem lại câu sai. |
| B2 | ⏳ Đang chờ | **Chế độ Luyện nghe Rảnh tay (Hands-free Player)** | `frontend/src/services/audioPlayerEngine.js`, `frontend/src/components/HandsFreeAudioModal.jsx`, `Header.jsx` | Tự động phát tuần tự: Từ Anh -> Nghĩa Việt -> Câu ví dụ -> Chuyển từ; điều chỉnh tốc độ đọc và khoảng nghỉ. |
| B3 | ⏳ Đang chờ | **Phân tích Tiến độ Cá nhân & Retention Curve** | `frontend/src/services/analyticsEngine.js`, `frontend/src/components/AnalyticsModal.jsx`, `Header.jsx` | Thống kê phân bổ Stage 0-5 của học viên, Heatmap hoạt động 30 ngày (bảo mật cá nhân). |
| B4 | ⏳ Đang chờ | **Chia sẻ Học phần bằng 1-Click Link** | `frontend/src/App.jsx`, `frontend/src/components/Header.jsx` | Tạo link `?share_set=<id>`, người nhận mở là học ngay và có nút "+ Lưu vào kho từ". |
| B5 | ⏳ Đang chờ | **PWA Offline-First Asset Cache** | `frontend/public/sw.js` | Lưu trữ static assets trong Service Worker để app mở được cả khi mất mạng. |
| B6 | ⏳ Đang chờ | **Verification Gate B & Push Git test** | Git branch: `test` | Chạy full test suite, build production, push lên `origin/test`. |
