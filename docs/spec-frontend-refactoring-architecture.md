# Kiến Trúc Tái Cấu Trúc Frontend & Phân Rã App.jsx (System Design Specification)

> **Role:** System Design (`realtimex-system-design`)  
> **Target Project:** QuizFast (`/Users/nguyenthoai/opencode/test`)  
> **Canonical Plan:** [PLAN.md](../PLAN.md) | **Debate Log:** [DUAL_BRAIN_MUSE_EXCHANGE_LOG.md](../DUAL_BRAIN_MUSE_EXCHANGE_LOG.md)  
> **Base SHA:** `15fc877f9ab951894c65ef3c2872adc2a9a98b52` on `develop`  
> **Review Status:** `APPROVED` for Dev Execution (`in_progress`)

---

## 1. Mục Đích & Quyết Định Kiến Trúc Cốt Lõi (Architecture Decision)

### 1.1 Vấn Đề
`frontend/src/App.jsx` hiện là một God Component dài **2.711 dòng**, tích hợp quá nhiều trách nhiệm phân tán:
- Quản lý đồng thời 15+ cờ boolean state cho các Dialog/Modal.
- Trực tiếp thao tác `window.history` (`pushState`, `replaceState`, `popstate`), gây xung đột điều hướng trên thiết bị di động (thoát nhầm PWA khi bấm Back vật lý, loop URL, trắng trang).
- Điều phối các tiến trình nền module-level singleton (`BatchFillRunner`, `Kokoro WASM audio worker`).
- Quản lý trạng thái đồng bộ đám mây và xác thực tài khoản đa người dùng.
- Điều phối phiên học từ vựng (SRS) và các thuật toán chấm điểm IPU.

### 1.2 Quyết Định (Architecture Decision)
Áp dụng **Strangler Pattern (Mô hình Rút ruột dần)** qua 7 giai đoạn tuần tự (Phase 0 đến Phase 6), biến `App.jsx` thành một **Composition Root** sạch sẽ (< 350 dòng code) với các nguyên tắc bất khả xâm phạm:
1. **Zero New Dependencies**: Tuyệt đối không cài thêm thư viện ngoài (không `react-router`, không `zustand`, không `redux`).
2. **Zero Storage Migration**: Bảo toàn 100% cơ chế lưu trữ (LocalStorage + IndexedDB + Sync Delta).
3. **Module Singleton Protection**: Giữ `BatchFillRunner` và `AudioEngine` ở module-level, UI hook chỉ đóng vai trò subscriber.
4. **HydrationGate Invariant**: Tuyệt đối cấm ghi storage trước khi `isHydrated === true`.
5. **Write-Through SRS & Verified Flush**: Mọi cập nhật SRS ghi bền vững ngay tại mutation time; điều hướng nội bộ phải `await flushPendingSrs()`.
6. **Popstate Sentinel Protocol**: Mỗi tầng modal đẩy 1 sentinel entry vào `history.state` để nuốt sự kiện Back vật lý trên mobile mà không làm lùi view chính.

---

## 2. Bản Đồ Ranh Giới Mô-Đun (Module Boundaries & Data Flow)

```mermaid
flowchart TD
    subgraph UI_Layer ["Tầng Giao Diện & Điều Phối"]
        AppRoot["App.jsx (Composition Root < 350 LOC)"]
        NavCtrl["useAppNavigation & historyAdapter.js"]
        DialogStack["components/modals/DialogStack.jsx"]
    end

    subgraph Domain_Contexts ["Tầng Quản Lý Nghiệp Vụ (Context / Custom Hooks)"]
        SyncCtx["context/SyncContext.jsx<br/>(Auth, Delta Sync, Offline Queue)"]
        StudyCtx["context/StudySessionContext.jsx<br/>(SRS Engine, IPU, Session Recovery)"]
        BatchHook["hooks/useBatchFillJob.js<br/>(Subscriber Hook)"]
    end

    subgraph Infrastructure_Singletons ["Tầng Dịch Vụ Nền & Bộ Nhớ (Singletons)"]
        BatchRunner["services/batchFillRunner.js (Module Singleton)"]
        AudioEngine["services/audioEngine.js & Kokoro Worker"]
        StorageEngine["services/storage.js<br/>(LocalStorage + IndexedDB quizfast_user_data_v2)"]
    end

    AppRoot --> NavCtrl
    AppRoot --> DialogStack
    AppRoot --> SyncCtx
    AppRoot --> StudyCtx

    DialogStack -. Giao thức Sentinel .-> NavCtrl
    SyncCtx --> StorageEngine
    StudyCtx --> StorageEngine
    BatchHook --> BatchRunner
    BatchRunner --> StorageEngine
    StudyCtx --> AudioEngine
```

---

## 3. Đặc Tả Giao Diện Chi Tiết (Detailed Interface Contracts)

### 3.1 Module Modals: `DialogStack.jsx`, `useModal.js`, `modalRegistry.js` (Phase 1)

```javascript
/**
 * @typedef {Object} ModalEntry
 * @property {string} id - Định danh duy nhất của modal (vd: 'create_set', 'settings')
 * @property {React.ComponentType} component - Component modal được render
 * @property {Object} [props] - Các props truyền vào modal
 * @property {number} [priority] - Mức ưu tiên cho startup modals (cao hơn hiển thị trước)
 */

/**
 * Interface cho useModal / DialogStack
 */
export const DialogStackAPI = {
  /** Mở một modal và đẩy lên đỉnh stack */
  open: (modalId, props = {}) => {},

  /** Đóng modal theo ID, hoặc đóng modal trên cùng nếu không truyền ID */
  close: (modalId) => {},

  /** Tiêu thụ sự kiện Back từ popstate: đóng modal trên cùng */
  closeTop: () => Boolean,

  /** Kiểm tra stack có modal đang mở không */
  hasOpenModal: () => Boolean,

  /** Kiểm tra có thể nuốt sự kiện Back không */
  canConsumeBack: () => Boolean,

  /** Lấy danh sách modal đang mở */
  getActiveModals: () => /** @type {ModalEntry[]} */ ([]),
};
```

**Ràng buộc kỹ thuật:**
- **Scroll-lock refcount**: Tăng biến đếm khi mở modal, giảm khi đóng. Chỉ khôi phục `overflow` của `body` khi refcount về đúng 0.
- **ESC key priority**: Phím ESC chỉ đóng modal ở tầng trên cùng (`activeModals[activeModals.length - 1]`).
- **Sentinel Entry**: Khi gọi `open()`, đẩy `{ isModalSentinel: true, modalId }` vào `history.state`. Khi đóng chủ động qua nút X hoặc ESC, gọi `history.back()` kèm token suppress để tránh xử lý popstate lần 2.

---

### 3.2 Module BatchFill & Audio: `useBatchFillJob.js` (Phase 2)

```javascript
/**
 * Interface cho useBatchFillJob Hook
 */
export function useBatchFillJob(targetSetId) {
  return {
    /** Trạng thái job hiện tại của set */
    job: /** @type {BatchJobState|null} */ (null),
    /** Bắt đầu job điền ví dụ cho bộ từ vựng */
    startJob: async (cards, options) => {},
    /** Huỷ tiến trình nhưng giữ nguyên các từ đã điền */
    cancelJob: () => {},
    /** Cờ báo job đang chạy */
    isRunning: false,
    /** Tiến độ hoàn thành: { completed, total, percentage } */
    progress: { completed: 0, total: 0, percentage: 0 },
  };
}
```

**Ràng buộc kỹ thuật:**
- `BatchFillRunner` giữ nguyên vị trí module-level singleton, tuyệt đối không di chuyển vào `useEffect`.
- Kiểm tra xác thực `setId` và `authSession` ở mỗi batch chunk để chống ghi nhầm set khi người dùng đổi tab hoặc đổi bộ từ vựng.
- Giữ nguyên timing 1-thread cho Kokoro WASM Audio Worker và giới hạn `MAX_PHASE3_CARDS = 30`.

---

### 3.3 Module Auth & Sync: `SyncContext.jsx`, `useSyncCoordinator.js` (Phase 3)

```javascript
/**
 * Interface cho SyncContext
 */
export const SyncContextAPI = {
  currentUser: /** @type {User|null} */ (null),
  isHydrated: /** @type {boolean} */ (false),
  syncStatus: /** @type {'idle'|'syncing'|'error'|'offline'} */ ('idle'),
  pendingQueueCount: /** @type {number} */ (0),

  /** Đồng bộ dữ liệu người dùng có delta tombstone */
  syncUserData: async (sets, folders, options) => {},
  
  /** Tải lại dữ liệu người dùng từ máy chủ */
  fetchUserData: async (token) => {},
  
  /** Đăng xuất an toàn: dọn dẹp hàng đợi offline in-memory của user hiện tại */
  logout: async () => {},
};
```

**Bất biến HydrationGate:**
```javascript
// BẤT BIẾN BẮT BUỘC TRONG MỌI HÀNH VI GHI STORAGE
if (!isHydrated) {
  console.warn('[HydrationGate] Ghi storage bị từ chối: Dữ liệu chưa hydrate hoàn tất.');
  return false;
}
```

**Xử lý 3 ca Chaos:**
1. **Logout khi còn offline queue**: Hàng đợi in-memory phải được huỷ hoặc gắn chặt với `userId` cũ, không chuyển giao sang người dùng đăng nhập tiếp theo.
2. **Token hết hạn giữa lúc gửi sync**: Trả về lỗi xác thực, chuyển `syncStatus = 'error'`, hiển thị toast thông báo, không xoá dữ liệu LocalStorage/IndexedDB.
3. **F5 giữa lúc sync**: Giao dịch IndexedDB atomic bảo đảm không ghi dữ liệu dở dang hoặc corrupt delta.

---

### 3.4 Module Study Session: `StudySessionContext.jsx` (Phase 4)

```javascript
/**
 * Interface cho StudySessionContext
 */
export const StudySessionContextAPI = {
  currentSet: /** @type {StudySet|null} */ (null),
  activeMode: /** @type {string} */ ('learn'),
  currentCard: /** @type {Card|null} */ (null),
  sessionStats: /** @type {SessionStats} */ ({}),

  /** Ghi nhận câu trả lời với Write-Through tức thì xuống IndexedDB */
  recordAnswer: async (isKnown, cardId) => {},

  /** Flush toàn bộ dữ liệu SRS đang chờ, chờ giao dịch tx.oncomplete */
  flushPendingSrs: async () => /** @type {Promise<boolean>} */ (true),

  /** Khôi phục phiên học sau khi F5 */
  restoreSession: (setId, mode) => {},
};
```

**Ràng buộc Write-Through & Điều hướng:**
- Mọi mutation chấm điểm SRS phải ghi ngay snapshot xuống IndexedDB staging bền vững.
- Điều hướng thoát màn học (không qua popstate) bắt buộc gọi `await flushPendingSrs()`. Nếu thất bại hoặc quá hạn 3000ms: huỷ điều hướng, hiển thị toast cảnh báo lỗi.
- Đặt `StudyProvider` bên trong `ErrorBoundary` của view học; cơ chế recovery và persist nằm bên ngoài để bảo vệ dữ liệu khi render bị crash.

---

### 3.5 Module History Adapter: `historyAdapter.js`, `useAppNavigation.js` (Phase 6)

```javascript
/**
 * History State Contract
 * @typedef {Object} HistoryState
 * @property {'library'|'study'} qfView - Màn hình chính đang hiển thị
 * @property {string} [setId] - ID của bộ từ vựng (nếu đang ở màn study)
 * @property {string} [mode] - Chế độ học (learn, test, match, due, ...)
 * @property {boolean} [isModalSentinel] - Cờ đánh dấu entry sentinel cho modal
 * @property {string} [modalId] - ID của modal liên kết với sentinel
 */

export const historyAdapter = {
  /** Chuyển sang xem thư viện */
  navigateToLibrary: (replace = false) => {},

  /** Chuyển sang màn hình học */
  navigateToStudy: (setId, mode = 'learn', replace = false) => {},

  /** Đẩy sentinel entry khi mở modal */
  pushModalSentinel: (modalId) => {},

  /** Lùi 1 bước trong lịch sử kèm token bỏ qua popstate lặp */
  consumeModalSentinel: () => {},

  /** Lắng nghe popstate với cơ chế phân phối ưu tiên Modal -> View */
  subscribe: (handler) => /** @type {() => void} */ (() => {}),
};
```

**Ràng buộc URL Controller v1:**
- Chỉ sử dụng root URL + `history.state` (không đổi pathname, không phụ thuộc Nginx fallback, không làm trắng trang khi offline).
- Khi hoàn thành Phase 6: Grep toàn bộ codebase frontend đạt đúng **0 điểm** gọi `window.history` trực tiếp ngoài `historyAdapter.js`.

---

## 4. Kế Hoạch Kiểm Thử & Lưới An Toàn (Testing & Safety Net)

Mọi Phase thi công bắt buộc vượt qua cổng kiểm thử tự động trước khi chuyển Phase kế tiếp:
1. **Frontend Tests**: `cd frontend && node --test 'tests/*.test.js'` (598 tests pass 100%).
2. **Backend Tests**: `cd backend && venv/bin/pytest tests/ -q` (368 tests pass 100%).
3. **Build Check**: `cd frontend && npm run build` (thành công không lỗi cú pháp hay thiếu import).
4. **Source-Grep Preservation**: Khi tách file, các test kiểm tra chuỗi mã nguồn chỉ được phép cập nhật đường dẫn file import mới, giữ nguyên 100% assertions.

---

## 5. Kế Hoạch Rollback & Giảm Thiểu Rủi Ro (Rollback Plan)

- **Strangler Pattern Isolation**: Mỗi Phase là một nhánh và PR độc lập. Nếu một Phase phát sinh lỗi hồi quy không thể xử lý trong 1 lượt commit, lập tức revert PR của Phase đó mà không làm ảnh hưởng các Phase đã hoàn thành trước đó.
- **Phase 5 Gate (Sets & Folders)**: Chỉ mở cổng nếu Profiler đo đạc chứng minh prop drilling gây re-render vượt ngưỡng. Nếu không vượt ngưỡng, giữ nguyên tại `App.jsx` theo đúng triết lý Ponytail.
