#!/usr/bin/env python3
"""
scripts/update_project_structure.py

Tự động quét cấu trúc dự án QuizFast (FastLearning), sinh Codemap chi tiết:
1. docs/CODEMAPS/INDEX.md
2. docs/CODEMAPS/frontend.md (Components, Services, Hooks)
3. docs/CODEMAPS/backend.md (Routes, Services, Models, Middleware)
4. Tự động đồng bộ mục '2. Bản Đồ Thư Mục Toàn Dự Án' trong ARCHITECTURE.md
5. Ghi log lịch sử cập nhật vào docs/CODEMAPS/SYNC_LOG.md
"""

import os
import sys
import re
from datetime import datetime
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

# Bảng mô tả mặc định cho các file đã biết nếu không tìm thấy comment ở đầu file
FILE_DESCRIPTIONS = {
    # Backend Core
    "backend/main.py": "Entry point FastAPI, CORS, Worker background 60s, mount routers",
    "backend/auth.py": "Bảo mật JWT, Token Revocation in-memory set, hash bcrypt, RBAC",
    "backend/config.py": "Load biến môi trường từ .env (Azure, LLM, SMTP, VAPID, DB)",
    "backend/database.py": "SQLAlchemy Engine & SessionLocal (SQLite/PostgreSQL)",
    "backend/models.py": "Database Models: User, StudySet, Folder, Schedule, Feedback, AudioCache...",
    "backend/requirements.txt": "Thư viện phụ thuộc Backend (FastAPI, SQLAlchemy, Playwright...)",
    "backend/middleware/rate_limiter.py": "Chống Spam & DDoS (IP / Endpoint sliding-window)",

    # Backend Routes
    "backend/routes/auth_routes.py": "Đăng ký, đăng nhập, logout blacklist, duyệt thành viên, phân lớp",
    "backend/routes/sync_routes.py": "Đồng bộ bộ từ/thư mục lên đám mây (Delta Sync & Tombstone)",
    "backend/routes/schedule_routes.py": "Lịch học phân bổ theo ngày/lớp, mock seed, time-travel GMT+7",
    "backend/routes/push_routes.py": "Web Push VAPID, subscribe, broadcast thông báo",
    "backend/routes/ai_routes.py": "AI Enrich, Suggest, Dịch nghĩa song ngữ, gợi ý từ",
    "backend/routes/import_routes.py": "Cào Quizlet chạy ngầm & nhập Google Sheets",
    "backend/routes/tts_routes.py": "API phát âm thanh TTS & prefetch đệm",
    "backend/routes/render_routes.py": "Render farm background audio synthesis",
    "backend/routes/feedback_routes.py": "Gửi feedback, báo lỗi kèm lọc HTML escape chống XSS",
    "backend/routes/admin_disk.py": "Thống kê dung lượng đĩa cache (Read-only, cache 60s)",
    "backend/routes/report_routes.py": "Báo cáo học tập & xuất CSV tiến độ",

    # Backend Services
    "backend/services/tts_service.py": "Azure Speech SSML, Disk Cache MD5 atomic write",
    "backend/services/voice_slots.py": "Danh mục canonical giọng đọc local + Azure fallback Sonia",
    "backend/services/ai_service.py": "Kết nối LLM bóc tách JSON chống markdown code fence",
    "backend/services/llm_router.py": "Router LLM và Cost Guard bảo vệ ngân sách",
    "backend/services/quizlet_scraper.py": "Cào Quizlet: urllib thử nhanh -> Playwright headless trích xuất __NEXT_DATA__",
    "backend/services/sheet_service.py": "Parser Google Sheets kèm bộ lọc kiểm tra host chống SSRF",
    "backend/services/email_service.py": "Gửi email duyệt thành viên & thông báo qua Brevo SMTP",
    "backend/services/phonetics_service.py": "Tự động tạo phiên âm quốc tế IPA qua CMUdict in-memory",
    "backend/services/import_queue.py": "Hàng đợi cào dữ liệu chạy ngầm kèm per-caller concurrency cap",
    "backend/services/activity_service.py": "Quản lý chuỗi ngày học Streak (GMT+7) và nhật ký hoạt động",
    "backend/services/render_queue.py": "Quản lý hàng đợi render farm âm thanh",
    "backend/services/image_service.py": "Upload & xử lý ảnh chụp màn hình báo lỗi",
    "backend/services/audio_serve.py": "Stream âm thanh với hỗ trợ X-Accel-Redirect Nginx",
    "backend/services/dictionary_service.py": "Tra cứu từ điển và phát âm phụ trợ",
    "backend/services/local_tts_service.py": "Dịch vụ phát âm cục bộ tích hợp offline",

    # Frontend Core
    "frontend/index.html": "HTML Template, preconnect Google Fonts Inter, meta viewport mobile",
    "frontend/vite.config.js": "Cấu hình Vite & Proxy `/api` tới backend port 8000",
    "frontend/src/main.jsx": "Vite entry point React 18, mount App root",
    "frontend/src/App.jsx": "Root App: Điều hướng chế độ học, quản lý Modals, User session",
    "frontend/src/index.css": "Design System hoàn chỉnh (Light theme mặc định + Dark tokens)",

    # Frontend Components
    "frontend/src/components/Header.jsx": "Thanh điều hướng: Dropdown Tạo/Thêm, Selector, Icons Group",
    "frontend/src/components/LibraryHome.jsx": "Thư viện học phần tổ chức theo kiến trúc Folder-First",
    "frontend/src/components/ModeNavigation.jsx": "Segmented Switcher 4 chế độ: Học & Ôn tập, Ghép thẻ, Chính tả, Trắc nghiệm",
    "frontend/src/components/LearnMode.jsx": "Trọng tâm: Thẻ 3D Flip, nút Nghe, Star, Quick Edit, Vuốt thẻ",
    "frontend/src/components/Card3DContainer.jsx": "Container thẻ 3D lật mặt trước/sau và hiệu ứng chuyển cảnh",
    "frontend/src/components/TermsList.jsx": "Bảng danh sách từ chi tiết bên dưới thẻ học kèm IPA và audio",
    "frontend/src/components/MatchMode.jsx": "Mini-game Ghép thẻ (Match Game) có 4-card guard & dedup",
    "frontend/src/components/SpellingMode.jsx": "Mini-game Nghe âm thanh - gõ đúng chính tả (Spelling Game)",
    "frontend/src/components/QuizMode.jsx": "Mini-game Trắc nghiệm 4 phương án lựa chọn có 4-card guard",
    "frontend/src/components/AdminModal.jsx": "Bảng điều khiển Quản trị: Quản lý học viên, Duyệt tài khoản, Lịch học",
    "frontend/src/components/AdminWorkspace.jsx": "Workspace quản trị toàn màn hình",
    "frontend/src/components/CreateSetModal.jsx": "Modal tạo bộ từ thủ công (Ponytail Auto-expanding)",
    "frontend/src/components/CreateVocabModal.jsx": "Modal thêm từ vựng mới vào bộ từ hiện tại",
    "frontend/src/components/DeleteFolderModal.jsx": "Xác nhận xóa thư mục, dồn từ về thư mục mặc định",
    "frontend/src/components/ImportModal.jsx": "Modal nhập từ Quizlet link, Google Sheets, text thuần",
    "frontend/src/components/DailyDueGreetingModal.jsx": "Chào buổi sáng & Thống kê từ đến hạn SRS hôm nay",
    "frontend/src/components/FeedbackModal.jsx": "Modal báo lỗi & gửi phản hồi kèm chụp ngữ cảnh",
    "frontend/src/components/AuthModal.jsx": "Modal Đăng nhập / Đăng ký tài khoản học viên / Logout",
    "frontend/src/components/ReminderOnboardingModal.jsx": "Modal xin quyền thông báo Web Push",
    "frontend/src/components/VoiceOnboardingModal.jsx": "Modal hướng dẫn và lựa chọn giọng đọc AI",
    "frontend/src/components/AnalyticsModal.jsx": "Biểu đồ năng suất học tập & 30-day heatmap",
    "frontend/src/components/SettingsModal.jsx": "Cài đặt cá nhân: Chọn giọng đọc, tốc độ, sao lưu/phục hồi",
    "frontend/src/components/HelpModal.jsx": "Modal hướng dẫn sử dụng các phím tắt và tính năng",
    "frontend/src/components/PrivacyModal.jsx": "Chính sách bảo mật và điều khoản dịch vụ",
    "frontend/src/components/HandsFreeAudioModal.jsx": "Chế độ nghe rảnh tay tự động phát âm theo chu kỳ",
    "frontend/src/components/BackgroundImportWidget.jsx": "Widget thông báo tiến độ nhập Quizlet chạy ngầm",
    "frontend/src/components/LobbyDeckSelector.jsx": "Lobby chọn bộ từ vựng trước khi vào chơi mini-game",
    "frontend/src/components/StudyActionBar.jsx": "Thanh công cụ thao tác học: Trộn thẻ, lặp lại, phím tắt",
    "frontend/src/components/SRSFeedbackBar.jsx": "Thanh đánh giá mức độ ghi nhớ SRS (Dễ, Vừa, Khó, Quên)",
    "frontend/src/components/TermAutocompleteInput.jsx": "Ô nhập từ vựng có gợi ý từ điển & tự điền nghĩa",
    "frontend/src/components/BatchFillModal.jsx": "Modal tự động bổ sung câu ví dụ và phiên âm hàng loạt",
    "frontend/src/components/CustomTimePickerModal.jsx": "Modal chọn giờ thông báo học tập tùy chỉnh",
    "frontend/src/components/LegacyAccountMigrationModal.jsx": "Modal hỗ trợ nâng cấp tài khoản cũ",
    "frontend/src/components/InstallAppCard.jsx": "Card hướng dẫn cài đặt PWA Web App lên màn hình chính",
    "frontend/src/components/ErrorBoundary.jsx": "Bắt lỗi component React toàn cục tránh trắng trang",
    "frontend/src/components/StudyModeErrorBoundary.jsx": "Bắt lỗi chuyên biệt cho các chế độ học tập",
    "frontend/src/components/HydrationGate.jsx": "Cổng chờ phục hồi dữ liệu IndexedDB/LocalStorage trước khi render",
    "frontend/src/components/ConfirmProvider.jsx": "Context Provider hiển thị hộp thoại xác nhận toàn app",
    "frontend/src/components/ConfirmDialog.jsx": "Hộp thoại xác nhận hành động nguy hiểm",
    "frontend/src/components/ToastStack.jsx": "Hệ thống thông báo Toast nổi góc màn hình",

    # Frontend Services
    "frontend/src/services/api.js": "Gọi REST API Backend: TTS stream, cào Quizlet, feedback, schedules",
    "frontend/src/services/auth.js": "Quản lý phiên đăng nhập: JWT, localStorage, Token revocation",
    "frontend/src/services/storage.js": "Quản lý dữ liệu LocalStorage & F5 session persistence",
    "frontend/src/services/storageAdapter.js": "Adapter đồng nhất tầng lưu trữ giữa LocalStorage và Cloud",
    "frontend/src/services/indexedDbStore.js": "Wrapper thao tác IndexedDB lưu trữ tập tin và dữ liệu lớn",
    "frontend/src/services/localAudioStorage.js": "Bộ nhớ IndexedDB lưu audio Kokoro on-device có LRU eviction",
    "frontend/src/services/kokoroClient.js": "Giao tiếp với Web Worker Kokoro TTS on-device",
    "frontend/src/services/kokoroWorker.js": "Worker chạy ONNX Runtime Web model Kokoro Q4 290MB",
    "frontend/src/services/parallelModelDownloader.js": "Tải song song đa luồng tệp trọng số ONNX Kokoro",
    "frontend/src/services/audioEngine.js": "Quản lý phát âm, audio priming, WebAudio pipeline",
    "frontend/src/services/audioPlayerEngine.js": "Trình phát âm thanh độc lập với kiểm soát luồng",
    "frontend/src/services/audioPrefetchManager.js": "Quản lý chiến lược tải trước âm thanh thông minh",
    "frontend/src/services/prefetchWords.js": "Tải trước âm thanh từ tiếp theo theo hàng đợi ưu tiên",
    "frontend/src/services/lruCache.js": "Cache LRU 60 phần tử cho Blob URL",
    "frontend/src/services/defaultSetsData.js": "Dữ liệu 2 bộ từ mẫu của Khách & Toàn bộ bộ từ Test của Admin",
    "frontend/src/services/srsEngine.js": "Thuật toán Spaced Repetition (SRS IPU) tính ngày đến hạn ôn tập",
    "frontend/src/services/termParser.js": "Tách loại từ (n, v, adj), bóc tách text thô gửi lên TTS",
    "frontend/src/services/streakService.js": "Tính chuỗi ngày học liên tục (Streak) theo GMT+7",
    "frontend/src/services/matchEngine.js": "Thuật toán sinh cặp thẻ & tính điểm mini-game Ghép thẻ",
    "frontend/src/services/spellingEngine.js": "Thuật toán kiểm tra lỗi gõ và chuẩn hóa dấu câu",
    "frontend/src/services/quizEngine.js": "Thuật toán sinh câu hỏi trắc nghiệm và phương án nhiễu",
    "frontend/src/services/pushNotification.js": "Quản lý đăng ký Service Worker và Web Push VAPID",
    "frontend/src/services/notificationService.js": "Dịch vụ gửi thông báo in-app và push",
    "frontend/src/services/exportFolderEngine.js": "Tiện ích xuất nhập thư mục và phân loại",
    "frontend/src/services/importParser.js": "Bộ phân tích cú pháp dữ liệu nhập vào từ text và CSV",
    "frontend/src/services/syncDiff.js": "So sánh và phát hiện xung đột dữ liệu đồng bộ đám mây",
    "frontend/src/services/dictionaryService.js": "Tra cứu nghĩa từ điển phụ trợ bên thứ ba",
    "frontend/src/services/wiktionaryService.js": "Tra cứu dữ liệu phát âm và nghĩa từ Wiktionary",
    "frontend/src/services/commonVocab.js": "Danh sách từ vựng phổ biến và tần suất sử dụng",
    "frontend/src/services/exampleMatcher.js": "Thuật toán khớp câu ví dụ phù hợp ngữ cảnh từ vựng",
    "frontend/src/services/batchExampleRunner.js": "Xử lý hàng loạt bổ sung câu ví dụ chạy nền",
    "frontend/src/services/chatgptPromptBuilder.js": "Trình tạo prompt chuẩn cho các yêu cầu AI",
    "frontend/src/services/analyticsEngine.js": "Đo lường thời gian học, số lượt lật thẻ và độ chính xác",
    "frontend/src/services/crashRecovery.js": "Tự động phục hồi trạng thái phiên học khi gặp sự cố crash",
    "frontend/src/services/installPrompt.js": "Quản lý sự kiện beforeinstallprompt PWA",
    "frontend/src/services/toast.js": "Bộ phát sự kiện hiển thị thông báo Toast nhanh",
}

def extract_file_docstring_or_comment(file_path: Path) -> str:
    """Đọc 5 dòng đầu file để lấy comment mô tả nếu có."""
    try:
        with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
            lines = [f.readline() for _ in range(5)]
            for line in lines:
                line_str = line.strip()
                if line_str.startswith("//") or line_str.startswith("#"):
                    comment = re.sub(r"^[/#\s*]+", "", line_str).strip()
                    if len(comment) > 5 and not comment.startswith("eslint") and not comment.startswith("prettier"):
                        return comment
                elif line_str.startswith('"""') or line_str.startswith("'''"):
                    doc = line_str.strip("'\"").strip()
                    if len(doc) > 5:
                        return doc
    except Exception:
        pass
    return ""

def get_file_desc(rel_path: str, full_path: Path) -> str:
    if rel_path in FILE_DESCRIPTIONS:
        return FILE_DESCRIPTIONS[rel_path]
    extracted = extract_file_docstring_or_comment(full_path)
    if extracted:
        return extracted
    return "Mô đun thành phần hệ thống"

def scan_directory(base_dir: Path, target_subdirs):
    """Quét các file trong danh sách thư mục chỉ định."""
    files_map = {}
    for subdir in target_subdirs:
        dir_path = base_dir / subdir
        if not dir_path.exists():
            continue
        for root, dirs, files in os.walk(dir_path):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d != "__pycache__" and d != "node_modules" and d != "venv"]
            for file in sorted(files):
                if file.startswith(".") or file.endswith(".pyc"):
                    continue
                full_path = Path(root) / file
                rel_path = full_path.relative_to(REPO_ROOT).as_posix()
                files_map[rel_path] = {
                    "name": file,
                    "rel_path": rel_path,
                    "desc": get_file_desc(rel_path, full_path)
                }
    return files_map

def generate_tree_representation():
    """Tạo biểu diễn cây thư mục chuẩn cho ARCHITECTURE.md."""
    lines = [
        "/Users/nguyenthoai/opencode/test/",
        "├── AGENTS.md                          # Single Source of Truth: Quy tắc cốt lõi, cấm/đúng, chống vết xe đổ",
        "├── ARCHITECTURE.md                    # Tài liệu kiến trúc, bản đồ thư mục & tính năng (File này)",
        "├── CONVENTIONS.md                     # Quy ước lập trình, design tokens CSS, phím tắt & commands",
        "├── DECISIONS.md                       # Nhật ký các quyết định kiến trúc quan trọng (ADR)",
        "├── LESSONS.md                         # Nhật ký các lỗi thực tế và cách fix (Bắt buộc cập nhật)",
        "├── ROADMAP.md                         # Lộ trình tính năng, tiến độ thực hiện",
        "├── MODULES.md                         # Phân rã 8 Module chi tiết & hướng dẫn truy vết lỗi",
        "├── module.md                          # Kho Prompt Review Code Mù chuyên biệt",
        "├── run.sh                             # Script khởi chạy 1-click cả Backend & Frontend",
        "├── render.yaml                        # File cấu hình deploy tự động lên Render.com",
        "│",
        "├── backend/                           # BACKEND FASTAPI (PYTHON 3.12+)",
        "│   ├── main.py                        # Entry point FastAPI, CORS, Worker định kỳ 60s",
        "│   ├── auth.py                        # Bảo mật JWT, Token Revocation in-memory set, hash bcrypt, RBAC",
        "│   ├── config.py                      # Load biến môi trường từ .env (Azure, LLM, SMTP, VAPID, DB)",
        "│   ├── database.py                    # SQLAlchemy Engine & SessionLocal",
        "│   ├── models.py                      # Database Models: User, StudySet, Folder, Schedule, Feedback, AudioCache...",
        "│   ├── quizlet.db                     # SQLite Database thực tế của hệ thống",
        "│   ├── requirements.txt               # Thư viện phụ thuộc Backend (FastAPI, SQLAlchemy, Playwright...)",
        "│   │",
        "│   ├── routes/                        # Các API Routers theo domain chức năng",
    ]

    # Quét backend/routes
    routes_dir = REPO_ROOT / "backend/routes"
    for f in sorted(routes_dir.glob("*.py")):
        if f.name.startswith("__"): continue
        rel = f"backend/routes/{f.name}"
        desc = get_file_desc(rel, f)
        lines.append(f"│   │   ├── {f.name:<30} # {desc}")

    lines.append("│   │")
    lines.append("│   ├── services/                      # Các dịch vụ xử lý nghiệp vụ độc lập")
    
    # Quét backend/services
    services_dir = REPO_ROOT / "backend/services"
    for f in sorted(services_dir.glob("*.py")):
        if f.name.startswith("__"): continue
        rel = f"backend/services/{f.name}"
        desc = get_file_desc(rel, f)
        lines.append(f"│   │   ├── {f.name:<30} # {desc}")

    lines.append("│   │")
    lines.append("│   ├── middleware/                    # Middleware bảo vệ")
    lines.append("│   │   └── rate_limiter.py            # Chống Spam & DDoS (IP / Endpoint sliding-window)")
    lines.append("│   │")
    lines.append("│   └── tests/                         # Bộ kiểm thử tự động chính thức (Pytest & Playwright)")
    lines.append("│       └── (Hơn 50+ test files: auth, scraper, tts, prefetch, sync, playwright)")
    lines.append("│")
    lines.append("├── frontend/                          # FRONTEND REACT 18 + VITE")
    lines.append("│   ├── index.html                     # HTML Template, preconnect Google Fonts Inter")
    lines.append("│   ├── vite.config.js                 # Cấu hình Vite & Proxy `/api` tới backend port 8000")
    lines.append("│   │")
    lines.append("│   └── src/")
    lines.append("│       ├── App.jsx                    # Root App: Điều hướng chế độ học, quản lý Modals, User session")
    lines.append("│       ├── main.jsx                   # Entry point React 18, mount DOM")
    lines.append("│       ├── index.css                  # Toàn bộ Design System (Light theme mặc định + Dark tokens)")
    lines.append("│       │")
    lines.append("│       ├── components/                # UI Components chia theo chức năng (40 components)")

    # Quét frontend/src/components
    comp_dir = REPO_ROOT / "frontend/src/components"
    for f in sorted(comp_dir.glob("*.jsx")):
        rel = f"frontend/src/components/{f.name}"
        desc = get_file_desc(rel, f)
        lines.append(f"│       │   ├── {f.name:<30} # {desc}")

    lines.append("│       │")
    lines.append("│       ├── hooks/                     # Custom React Hooks")
    hooks_dir = REPO_ROOT / "frontend/src/hooks"
    if hooks_dir.exists():
        for f in sorted(hooks_dir.glob("*.js")):
            rel = f"frontend/src/hooks/{f.name}"
            desc = get_file_desc(rel, f)
            lines.append(f"│       │   ├── {f.name:<30} # {desc}")

    lines.append("│       │")
    lines.append("│       └── services/                  # Business Logic & Client Services (Frontend)")
    fe_services_dir = REPO_ROOT / "frontend/src/services"
    for f in sorted(fe_services_dir.glob("*.js")):
        rel = f"frontend/src/services/{f.name}"
        desc = get_file_desc(rel, f)
        lines.append(f"│           ├── {f.name:<30} # {desc}")

    lines.append("│")
    lines.append("└── cache/                             # THƯ MỤC CACHE NỘI BỘ")
    lines.append("    └── audio/                         # Chứa các file mp3 sinh từ Azure TTS (Key: MD5 hash, No TTL)")
    return "\n".join(lines)

def update_architecture_md(tree_text: str):
    """Thay thế block tree trong ARCHITECTURE.md một cách an toàn."""
    arch_file = REPO_ROOT / "ARCHITECTURE.md"
    if not arch_file.exists():
        return False, "ARCHITECTURE.md không tồn tại"
    
    content = arch_file.read_text(encoding="utf-8")
    pattern = r"(## 2\. Bản Đồ Thư Mục Toàn Dự Án \(Complete Directory Layout\)\s*\n\s*```\n)([\s\S]*?)(\n```)"
    match = re.search(pattern, content)
    if not match:
        return False, "Không tìm thấy section '2. Bản Đồ Thư Mục Toàn Dự Án' trong ARCHITECTURE.md"

    new_content = content[:match.start(2)] + tree_text + content[match.end(2):]
    if new_content == content:
        return False, "Không có thay đổi trong ARCHITECTURE.md"

    arch_file.write_text(new_content, encoding="utf-8")
    return True, "Đã cập nhật ARCHITECTURE.md thành công"

def write_codemaps():
    """Tạo bộ Codemap chuyên sâu trong docs/CODEMAPS/."""
    codemaps_dir = REPO_ROOT / "docs" / "CODEMAPS"
    codemaps_dir.mkdir(parents=True, exist_ok=True)
    today = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # 1. INDEX.md
    index_content = f"""# QuizFast System Codemaps

**Cập nhật lần cuối:** {today}
**Mục tiêu:** Bản đồ tra cứu kiến trúc và liên kết thành phần từ Frontend đến Backend.
**Hỗ trợ Semantic Indexing:** Tích hợp với CodeGraph daemon (`.codegraph/`).

## Danh Mục Codemap Chuyên Sâu

| Tài Liệu | Khu Vực Phụ Trách | Số Lượng Thành Phần |
|---|---|---|
| [Frontend Codemap](frontend.md) | `frontend/src/components`, `services`, `hooks` | 40 Components, 36 Services |
| [Backend Codemap](backend.md) | `backend/routes`, `services`, `models`, `middleware` | 11 Routers, 16 Services |
| [Architecture Overview](../../ARCHITECTURE.md) | Bản đồ kiến trúc hệ thống tổng quan | Toàn dự án |
| [Modules Breakdown](../../MODULES.md) | Phân rã 8 module nghiệp vụ & luồng dữ liệu | Chi tiết FE ⟷ BE |

---
*Codemap này được sinh và bảo trì tự động định kỳ bởi `scripts/update_project_structure.py`.*
"""
    (codemaps_dir / "INDEX.md").write_text(index_content, encoding="utf-8")

    # 2. frontend.md
    fe_components = scan_directory(REPO_ROOT, ["frontend/src/components"])
    fe_services = scan_directory(REPO_ROOT, ["frontend/src/services"])
    fe_hooks = scan_directory(REPO_ROOT, ["frontend/src/hooks"])

    fe_content = f"""# Frontend Architecture & Component Codemap

**Cập nhật lần cuối:** {today}
**Stack:** React 18, Vite, Tailwind CSS / Custom Design Tokens, IndexedDB, Web Workers (Kokoro ONNX)

## 1. UI Components ({len(fe_components)} components)

| Component | Vị Trí | Trách Nhiệm & Chức Năng |
|---|---|---|
"""
    for rel, data in sorted(fe_components.items()):
        fe_content += f"| `{data['name']}` | `{rel}` | {data['desc']} |\n"

    fe_content += f"""
## 2. Frontend Services & Engines ({len(fe_services)} services)

| Service | Vị Trí | Trách Nhiệm & Chức Năng |
|---|---|---|
"""
    for rel, data in sorted(fe_services.items()):
        fe_content += f"| `{data['name']}` | `{rel}` | {data['desc']} |\n"

    fe_content += f"""
## 3. Custom Hooks ({len(fe_hooks)} hooks)

| Hook | Vị Trí | Trách Nhiệm & Chức Năng |
|---|---|---|
"""
    for rel, data in sorted(fe_hooks.items()):
        fe_content += f"| `{data['name']}` | `{rel}` | {data['desc']} |\n"

    (codemaps_dir / "frontend.md").write_text(fe_content, encoding="utf-8")

    # 3. backend.md
    be_routes = scan_directory(REPO_ROOT, ["backend/routes"])
    be_services = scan_directory(REPO_ROOT, ["backend/services"])

    be_content = f"""# Backend Architecture & Service Codemap

**Cập nhật lần cuối:** {today}
**Stack:** FastAPI (Python 3.12+), SQLAlchemy, SQLite / PostgreSQL, Playwright Scraper, Azure TTS, LLM Router

## 1. API Routers ({len(be_routes)} routers)

| Router | Vị Trí | Trách Nhiệm & Domain API |
|---|---|---|
"""
    for rel, data in sorted(be_routes.items()):
        be_content += f"| `{data['name']}` | `{rel}` | {data['desc']} |\n"

    be_content += f"""
## 2. Business Services ({len(be_services)} services)

| Service | Vị Trí | Trách Nhiệm & Nghiệp Vụ |
|---|---|---|
"""
    for rel, data in sorted(be_services.items()):
        be_content += f"| `{data['name']}` | `{rel}` | {data['desc']} |\n"

    (codemaps_dir / "backend.md").write_text(be_content, encoding="utf-8")

def main():
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Bắt đầu quét và đồng bộ cấu trúc dự án...")
    
    # 1. Sinh Tree và cập nhật ARCHITECTURE.md
    tree = generate_tree_representation()
    arch_changed, msg = update_architecture_md(tree)
    print(f"- ARCHITECTURE.md: {msg}")

    # 2. Sinh bộ Codemap chi tiết
    write_codemaps()
    print("- Bộ Codemaps docs/CODEMAPS/: Đã cập nhật (INDEX.md, frontend.md, backend.md)")

    # 3. Kiểm tra thay đổi bằng Git diff
    log_file = REPO_ROOT / "docs" / "CODEMAPS" / "SYNC_LOG.md"
    today_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(log_file, "a", encoding="utf-8") as f:
        f.write(f"- [{today_str}] Đồng bộ cấu trúc thành công. (ARCHITECTURE.md thay đổi: {arch_changed})\n")

    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Hoàn tất đồng bộ!")

if __name__ == "__main__":
    main()

