# Tách State Machine useStudySession khỏi LearnMode.jsx

Rút toàn bộ logic điều khiển phiên học flashcard, thuật toán lặp lại ngắt quãng (SRS), và lưu trữ tiến độ (session persistence) khỏi component hiển thị `LearnMode.jsx` thành một Deep Hook `useStudySession`.

## Status

Accepted

## Context

`LearnMode.jsx` đã phình to hơn 2,040 dòng do gộp chung logic hiển thị giao diện với thuật toán quản lý hàng đợi học tập, xử lý re-learning, đồng bộ SRS, phím tắt, cử chỉ swipe, và lưu trữ localStorage.
Khi logic nghiệp vụ nằm lẫn với DOM JSX, việc viết unit test độc lập cho thuật toán SRS rất khó khăn và tốn kém tài nguyên.

## Decision

1. **Tạo Deep Hook `useStudySession`** (`frontend/src/hooks/useStudySession.js`):
   - Đóng gói toàn bộ hàng đợi `activeQueue`, các mảng `learnedIds`, `forgottenIds`, và trạng thái `isFlipped`.
   - Quản lý quy tắc SRS: khi người học bấm Chưa thuộc (`recordAnswer(false)`), giữ nguyên cấp độ SRS và chèn lại thẻ sau 2-10 vị trí trong hàng đợi (luật AGENTS.md 2.14).
   - Tự động lưu và khôi phục `sessionProgress` trong `localStorage` qua `storage.js`.
   - Cung cấp interface tinh gọn: `{ currentCard, currentIndex, totalCards, isFlipped, flip, recordAnswer, resetSession, progressPercentage, isFinished, sessionStats }`.
2. **Khả năng kiểm thử độc lập**: Hỗ trợ môi trường Node.js test runner (`node --test`) không phụ thuộc vào React DOM.
3. **Cắt giảm `LearnMode.jsx`**: Thu gọn ~320 dòng mã quản lý refs và queue rải rác.

## Consequences

- Bộ unit test `useStudySession.test.js` (7 test cases) chạy pass 100% trong 25ms.
- `LearnMode.jsx` trở thành một view component thuần túy, an toàn hơn nhiều khi bảo trì UI/UX.
