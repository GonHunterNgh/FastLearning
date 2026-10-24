import test from 'node:test';
import assert from 'node:assert/strict';

// Mock localStorage in Node.js test environment if absent
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) || null,
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

const { useStudySession, StudySession } = await import('../src/hooks/useStudySession.js');
const { saveSessionProgress, getSessionProgress } = await import('../src/services/storage.js');

const sampleCards = [
  { id: 'c1', term: 'abandon (v)', definition: 'từ bỏ' },
  { id: 'c2', term: 'acquisition (n)', definition: 'sự mua lại' },
  { id: 'c3', term: 'campaigning (n)', definition: 'chiến dịch' },
  { id: 'c4', term: 'debtor (n)', definition: 'con nợ' },
  { id: 'c5', term: 'fortune (n)', definition: 'gia tài' },
  { id: 'c6', term: 'guardian (n)', definition: 'người giám hộ' },
];

test('useStudySession: Khởi tạo session với danh sách thẻ hợp lệ', () => {
  const session = useStudySession(sampleCards);

  assert.equal(session.totalCards, 6, 'Tổng số thẻ phải bằng 6');
  assert.equal(session.currentIndex, 0, 'Vị trí ban đầu là 0');
  assert.equal(session.currentCard.id, 'c1', 'Thẻ hiện tại đầu tiên là c1');
  assert.equal(session.isFlipped, false, 'Trạng thái lật ban đầu là false');
  assert.equal(session.isFinished, false, 'Chưa kết thúc phiên học');
  assert.equal(session.progressPercentage, 0, 'Tiến độ ban đầu là 0%');
  assert.equal(session.activeQueue.length, 6, 'Hàng đợi đang hoạt động có 6 thẻ');
  assert.equal(session.learnedIds.size, 0, 'Chưa có từ nào thuộc');
  assert.equal(session.forgottenIds.size, 0, 'Chưa có từ nào chưa thuộc');
});

test('useStudySession: flip() chuyển đổi qua lại trạng thái lật thẻ', () => {
  const session = useStudySession(sampleCards);

  assert.equal(session.isFlipped, false);
  session.flip();
  assert.equal(session.isFlipped, true, 'Sau flip() phải là true');
  session.flip();
  assert.equal(session.isFlipped, false, 'Flip lại lần nữa phải về false');
});

test('useStudySession: recordAnswer(true) tăng tiến độ và chuyển sang thẻ tiếp theo', () => {
  const session = useStudySession(sampleCards);

  assert.equal(session.currentCard.id, 'c1');
  assert.equal(session.currentIndex, 0);
  assert.equal(session.progressPercentage, 0);

  // Đánh dấu c1 là Thuộc
  session.recordAnswer(true);

  assert.ok(session.learnedIds.has('c1'), 'c1 phải có trong learnedIds');
  assert.equal(session.currentCard.id, 'c2', 'Thẻ hiện tại chuyển sang c2');
  assert.equal(session.currentIndex, 1, 'currentIndex tăng lên 1');
  assert.equal(session.progressPercentage, Math.round((1 / 6) * 100), 'Tiến độ tăng lên');
  assert.equal(session.isFlipped, false, 'isFlipped được reset về false');
  assert.equal(session.sessionStats.reviewedCount, 1, 'Lượt học tăng lên 1');
  assert.equal(session.sessionStats.learnedCount, 1, 'Số từ thuộc là 1');
});

test('useStudySession: recordAnswer(false) chèn lại thẻ sau 2-10 vị trí và không kết thúc cho đến khi thuộc', () => {
  const session = useStudySession(sampleCards);

  // Thẻ ban đầu: c1, c2, c3, c4, c5, c6
  assert.equal(session.currentCard.id, 'c1');
  const initialStage = session.currentCard.srs?.stage ?? 0;

  // Bấm Chưa thuộc trên c1
  session.recordAnswer(false);

  // 1. Phải thêm vào forgottenIds
  assert.ok(session.forgottenIds.has('c1'), 'c1 phải có trong forgottenIds');

  // 2. Thẻ tiếp theo phải là c2
  assert.equal(session.currentCard.id, 'c2', 'Thẻ hiện tại tiếp theo là c2');

  // 3. c1 phải vẫn còn trong activeQueue và nằm ở vị trí từ 2 đến 10 vị trí tiếp theo
  const reinsertedIndex = session.activeQueue.findIndex((c) => c.id === 'c1');
  assert.ok(reinsertedIndex >= 1, `c1 phải được chèn lại sau trong hàng đợi (vị trí thực tế: ${reinsertedIndex})`);
  assert.ok(reinsertedIndex <= 10, `c1 phải được chèn trong khoảng 2-10 (vị trí: ${reinsertedIndex})`);

  // 4. Cấp độ SRS của c1 được giữ nguyên, không bị phạt hạ cấp
  const reinsertedCard = session.activeQueue[reinsertedIndex];
  assert.equal(reinsertedCard.srs?.stage ?? 0, initialStage, 'SRS stage không bị giảm');

  // 5. Phiên học KHÔNG được kết thúc khi chưa thuộc c1
  assert.equal(session.isFinished, false);

  // Trả lời Thuộc cho tất cả các thẻ còn lại
  while (!session.isFinished) {
    session.recordAnswer(true);
  }

  // Kết thúc phiên học khi c1 và tất cả thẻ đã thuộc
  assert.equal(session.isFinished, true);
  assert.ok(session.learnedIds.has('c1'), 'c1 cuối cùng phải được thuộc');
  assert.equal(session.progressPercentage, 100);
  assert.equal(session.activeQueue.length, 0);
});

test('useStudySession: Khôi phục session từ localStorage', () => {
  localStorage.clear();
  const setId = 'test-set-restore-42';

  // Lưu tiến trình phiên học dở dang: đã thuộc c1, còn lại c2, c3
  saveSessionProgress(setId, {
    remainingCardIds: ['c2', 'c3'],
    studiedCardIds: ['c1'],
    scope: 'all',
  });

  const session = useStudySession({
    setId,
    cards: sampleCards.slice(0, 3), // c1, c2, c3
    initialScope: 'all',
  });

  // Phiên phải khôi phục đúng thẻ đang chờ
  assert.equal(session.currentCard.id, 'c2', 'Thẻ hiện tại phải là c2');
  assert.deepEqual(session.activeQueue.map((c) => c.id), ['c2', 'c3'], 'activeQueue phải khôi phục đúng');
  assert.ok(session.learnedIds.has('c1'), 'learnedIds phải chứa c1');
  assert.equal(session.totalCards, 3, 'Tổng số thẻ là 3');
  assert.equal(session.currentIndex, 1, 'currentIndex là 1');
  assert.equal(session.progressPercentage, 33, 'Tiến độ là 33%');
});

test('useStudySession: resetSession làm mới phiên học từ đầu', () => {
  localStorage.clear();
  const setId = 'test-set-reset';
  const session = useStudySession({
    setId,
    cards: sampleCards.slice(0, 3),
  });

  session.recordAnswer(true);
  session.recordAnswer(false);
  assert.ok(session.learnedIds.size > 0 || session.forgottenIds.size > 0);

  session.resetSession();

  assert.equal(session.currentIndex, 0);
  assert.equal(session.currentCard.id, 'c1');
  assert.equal(session.progressPercentage, 0);
  assert.equal(session.learnedIds.size, 0);
  assert.equal(session.forgottenIds.size, 0);
  assert.equal(session.isFlipped, false);
  assert.equal(getSessionProgress(setId), null, 'localStorage session progress phải được xoá');
});

test('useStudySession: Quản lý phiên học tự do vs Ôn hạn hôm nay (isDailyDueMode)', () => {
  const todayStr = '2026-10-12';
  const cardsWithSRS = [
    { id: 'due1', term: 'word1', srs: { dueDate: '2026-10-10', stage: 1 } }, // Đã quá hạn -> Due
    { id: 'notDue1', term: 'word2', srs: { dueDate: '2026-10-25', stage: 2 } }, // Chưa đến hạn
  ];

  // Chế độ ôn hạn: scope = 'due'
  const dueSession = useStudySession({
    cards: cardsWithSRS,
    initialScope: 'due',
    todayStr,
  });

  assert.equal(dueSession.isDailyDueMode, true);
  assert.equal(dueSession.totalCards, 1, 'Chỉ lọc thẻ đến hạn hôm nay');
  assert.equal(dueSession.currentCard.id, 'due1');

  // Chế độ học tự do: scope = 'all'
  const freeSession = useStudySession({
    cards: cardsWithSRS,
    initialScope: 'all',
    todayStr,
  });

  assert.equal(freeSession.isDailyDueMode, false);
  assert.equal(freeSession.totalCards, 2, 'Học tự do bao gồm tất cả các thẻ');
});


test('useStudySession: Two-Flag Relearning (thẻ bấm Chưa thuộc phải bấm Thuộc 2 lần mới rời hàng đợi) & Hoàn tác (undoLastAnswer)', () => {
  const session = useStudySession({
    set: { id: 'set-2flag', title: 'Bộ 2 Cờ' },
    cards: [
      { id: 'w1', term: 'abandon', definition: 'từ bỏ' },
      { id: 'w2', term: 'resilient', definition: 'kiên cường' },
    ],
    initialScope: 'all',
    todayStr: '2026-10-15',
  });

  // Lần gặp đầu tiên: bấm Chưa thuộc (false) cho w1 -> w1 vào forgottenIds và xếp lại cuối hàng đợi
  session.recordAnswer(false);
  assert.equal(session.forgottenIds.has('w1'), true);
  assert.equal(session.learnedIds.has('w1'), false);
  assert.equal(session.currentCard.id, 'w2');

  // Chấm Thuộc cho w2 -> w2 thuộc ngay vì chưa từng quên
  session.recordAnswer(true);
  assert.equal(session.learnedIds.has('w2'), true);
  assert.equal(session.currentCard.id, 'w1');

  // Gặp lại w1 lần 1: bấm Thuộc (true) -> mới đạt 1/2 cờ (masteryFlags = 1), CHƯA được vào learnedIds!
  session.recordAnswer(true);
  assert.equal(session.learnedIds.has('w1'), false, 'Thẻ từng quên mới bấm Thuộc 1 lần chưa được thoát hàng đợi');
  assert.equal(session.isFinished, false);
  assert.equal(session.currentCard.id, 'w1');
  assert.equal(session.currentCard.masteryFlags, 1);

  // Test Undo: hoàn tác lại bước vừa bấm Thuộc lần 1 của w1
  assert.equal(session.canUndo, true);
  const undone = session.undoLastAnswer();
  assert.ok(undone);
  assert.equal(undone.id, 'w1');
  assert.equal(session.currentCard.id, 'w1');
  assert.equal(session.currentCard.masteryFlags || 0, 0);

  // Bấm Thuộc 2 lần liên tiếp cho w1 -> đạt 2/2 cờ -> hoàn thành phiên!
  session.recordAnswer(true);
  assert.equal(session.learnedIds.has('w1'), false);
  session.recordAnswer(true);
  assert.equal(session.learnedIds.has('w1'), true, 'Đạt đủ 2 cờ liên tiếp -> vào learnedIds');
  assert.equal(session.isFinished, true);
});

test('useStudySession: studyWeak() giữ nguyên danh sách từ yếu và chỉ học đúng các từ quên', () => {
  const session = useStudySession({
    set: { id: 'set-weak-test', title: 'Bộ Test Từ Yếu' },
    cards: [
      { id: 'c1', term: 'freedom', definition: 'tự do' },
      { id: 'c2', term: 'pursuit', definition: 'mục tiêu' },
      { id: 'c3', term: 'thief', definition: 'kẻ trộm' },
    ],
    initialScope: 'all',
    todayStr: '2026-10-24',
  });

  // c1: Chưa thuộc (vào forgottenIds)
  session.recordAnswer(false);
  assert.equal(session.forgottenIds.has('c1'), true);

  // c2: Thuộc
  session.recordAnswer(true);

  // c3: Thuộc
  session.recordAnswer(true);

  // c1 gặp lại: bấm thuộc 2 lần để hoàn thành phiên
  session.recordAnswer(true);
  session.recordAnswer(true);
  assert.equal(session.isFinished, true);
  assert.equal(session.forgottenIds.size, 1);
  assert.ok(session.forgottenIds.has('c1'));

  // Bấm học lại từ yếu
  session.studyWeak();
  assert.equal(session.studyScope, 'weak');
  assert.equal(session.totalCards, 1, 'Chỉ chứa đúng 1 thẻ đã quên c1');
  assert.equal(session.activeQueue.length, 1);
  assert.equal(session.activeQueue[0].id, 'c1');
});
