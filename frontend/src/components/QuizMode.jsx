import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  HelpCircle,
  CheckCircle2,
  XCircle,
  Volume2,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Trophy,
  Award,
  Sparkles,
  AlertCircle,
  FileQuestion,
  ChevronRight,
} from 'lucide-react';
import {
  generateQuiz,
  checkAnswer,
  evaluateQuizResults,
  explainWrongAnswer,
  getAvailableQuizTypes,
} from '../services/quizEngine';
import { playAudio, stopAudio, fetchBatchPhonetics } from '../services/api';
import { getTargetSpellingWord, diffSpelling } from '../services/spellingEngine';
import { cleanTextForTTS, parseCardTerm, parseDefinitionContent, sanitizeDisplayIpa } from '../services/termParser';
import { audioPrefetchManager } from '../services/audioPrefetchManager';
import { toast } from '../services/toast';
import CombinedTestView from './CombinedTestView';

export default function QuizMode({
  set,
  sets = [],
  recentLearnedCards = [],
  onSelectSet,
  onBackToLearn,
}) {
  const [selectedDeckSource, setSelectedDeckSource] = useState('current');
  const [questionCountChoice, setQuestionCountChoice] = useState(() => {
    const total = (set?.cards || []).length;
    if (total > 0 && total <= 10) return total;
    return 10;
  });

  // Deck lựa chọn
  const effectiveDeck = useMemo(() => {
    if (selectedDeckSource === 'recent' && recentLearnedCards.length >= 1) {
      return {
        id: 'recent',
        title: 'Các từ vừa học gần nhất',
        cards: recentLearnedCards,
      };
    }
    if (selectedDeckSource !== 'current' && selectedDeckSource !== 'recent') {
      const target = sets.find((s) => s.id === selectedDeckSource);
      if (target && Array.isArray(target.cards)) {
        return target;
      }
    }
    return set || { id: 'default', title: 'Học phần', cards: [] };
  }, [selectedDeckSource, recentLearnedCards, sets, set]);

  const effectiveCards = effectiveDeck?.cards || [];
  const availableQuizTypes = useMemo(() => getAvailableQuizTypes(effectiveCards), [effectiveCards]);
  const [activeTypeFilter, setActiveTypeFilter] = useState('mixed'); // 'mixed' | 'multiple_choice' | 'true_false' | 'fill_blank' | 'collocation_cloze' | 'word_family'

  useEffect(() => {
    if (
      (activeTypeFilter === 'collocation_cloze' && !availableQuizTypes.hasCollocationCloze) ||
      (activeTypeFilter === 'word_family' && !availableQuizTypes.hasWordFamily)
    ) {
      setActiveTypeFilter('mixed');
    }
  }, [activeTypeFilter, availableQuizTypes.hasCollocationCloze, availableQuizTypes.hasWordFamily]);

  // Trạng thái bài thi
  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [userAnswers, setUserAnswers] = useState({});
  const [selectedOption, setSelectedOption] = useState(null);
  const [answerState, setAnswerState] = useState('answering'); // 'answering' | 'checked'
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [fetchedIpaMap, setFetchedIpaMap] = useState({});
  const [isFinished, setIsFinished] = useState(false);
  const [quizResults, setQuizResults] = useState(null);
  const [isCombinedTestOpen, setIsCombinedTestOpen] = useState(false);

  const advanceTimerRef = useRef(null);
  const advancedForQuestionRef = useRef(null);
  const quizGenRef = useRef(0);

  // Khởi tạo bài thi mới
  const initQuiz = useCallback(() => {
    quizGenRef.current += 1;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }

    if (!effectiveCards || effectiveCards.length === 0) {
      setQuestions([]);
      return;
    }
    const count = Math.min(questionCountChoice, Math.max(effectiveCards.length, 5));
    const mixedTypes = ['multiple_choice', 'true_false', 'fill_blank'];
    if (availableQuizTypes.hasCollocationCloze) mixedTypes.push('collocation_cloze');
    if (availableQuizTypes.hasWordFamily) mixedTypes.push('word_family');

    const includeTypes =
      activeTypeFilter === 'mixed'
        ? mixedTypes
        : [activeTypeFilter];

    const generated = generateQuiz(effectiveCards, {
      count,
      includeTypes,
    });

    setQuestions(generated);
    setCurrentIndex(0);
    setUserAnswers({});
    setSelectedOption(null);
    setAnswerState('answering');
    setIsFinished(false);
    setQuizResults(null);
    advancedForQuestionRef.current = null;
  }, [effectiveCards, questionCountChoice, activeTypeFilter, availableQuizTypes]);

  const deckKey = `${effectiveDeck?.id || 'none'}-${effectiveCards.length}-${questionCountChoice}-${selectedDeckSource}-${activeTypeFilter}`;
  const prevDeckKeyRef = useRef('');

  useEffect(() => {
    if (prevDeckKeyRef.current !== deckKey) {
      prevDeckKeyRef.current = deckKey;
      initQuiz();
    }
  }, [deckKey, initQuiz]);

  // Prefetch: câu hỏi lấy từ bộ thẻ trộn, không theo index deck → prefetch theo thẻ cụ thể
  useEffect(() => {
    const current = questions[currentIndex];
    const next = questions[currentIndex + 1];
    audioPrefetchManager.prefetchCardsNow([current?.card, next?.card].filter(Boolean), undefined, { headwordsOnly: true });
  }, [currentIndex, questions]);

  useEffect(() => {
    return () => {
      quizGenRef.current += 1;
      if (advanceTimerRef.current) {
        clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
      stopAudio();
    };
  }, []);

  const currentQuestion = questions[currentIndex] || null;

  const questionHeadword = useMemo(() => {
    if (!currentQuestion) return '';
    return (
      currentQuestion.headword ||
      parseCardTerm(currentQuestion.card?.term || '')?.cleanWord ||
      currentQuestion.card?.term ||
      ''
    );
  }, [currentQuestion]);

  const questionIpa = useMemo(() => {
    if (!currentQuestion?.card) return '';
    const card = currentQuestion.card;
    const rawIpa =
      fetchedIpaMap[card.id] ||
      card.ipa ||
      parseCardTerm(card.term || '')?.inlineIpa ||
      parseDefinitionContent(card.definition || '', card.term || '')?.ipa ||
      '';
    return sanitizeDisplayIpa(rawIpa, questionHeadword);
  }, [currentQuestion, fetchedIpaMap, questionHeadword]);

  useEffect(() => {
    const cardId = currentQuestion?.card?.id;
    if (!cardId || !questionHeadword || questionIpa) return;
    const wordCount = questionHeadword.trim().split(/\s+/).filter(Boolean).length;
    if (wordCount === 0 || wordCount > 3) return;
    let cancelled = false;
    fetchBatchPhonetics([questionHeadword])
      .then((res) => {
        if (cancelled || !res) return;
        const cleanIpa = sanitizeDisplayIpa(res[questionHeadword] || '', questionHeadword);
        if (cleanIpa) {
          setFetchedIpaMap((prev) => (prev[cardId] === cleanIpa ? prev : { ...prev, [cardId]: cleanIpa }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentQuestion?.card?.id, questionHeadword, questionIpa]);

  // Giải thích ngay lúc sai (dùng chung helper với màn xem lại cuối bài)
  const selectedAnswerValue = selectedOption
    ? (selectedOption.text !== undefined ? selectedOption.text : selectedOption.value)
    : null;
  const checkedWrongInfo =
    answerState === 'checked' &&
    selectedAnswerValue != null &&
    currentQuestion &&
    !checkAnswer(currentQuestion, selectedAnswerValue).isCorrect
      ? explainWrongAnswer(currentQuestion, selectedAnswerValue, effectiveCards)
      : null;

  const speakTokenRef = useRef(0);

  // Phát âm chuẩn native (cho phép ngắt/bấm lại ngay lập tức, playAudio tự stop audio cũ)
  const handleSpeak = useCallback(async (text) => {
    if (!text) return;
    const token = ++speakTokenRef.current;
    try {
      setIsPlayingAudio(true);
      await playAudio(text);
    } catch (e) {
      const msg = (typeof navigator !== 'undefined' && !navigator.onLine)
        ? 'Mất kết nối mạng. Vui lòng kiểm tra lại.'
        : (e?.status === 429 || e?.message?.includes('429'))
          ? 'Đã đạt giới hạn lượt phát âm. Thử lại sau.'
          : (e?.message?.includes('Kokoro') || e?.message?.includes('model'))
            ? 'Giọng đọc trên thiết bị chưa sẵn sàng.'
            : (e?.message || 'Máy chủ chưa sẵn sàng phát âm thanh.');
      toast(msg, { type: 'error', key: 'tts' });
    } finally {
      if (speakTokenRef.current === token) {
        setIsPlayingAudio(false);
      }
    }
  }, []);

  // Chọn câu trả lời
  const handleSelectOption = (option) => {
    if (answerState === 'checked' || !currentQuestion) return;

    const answerValue = option.text !== undefined ? option.text : option.value;
    setSelectedOption(option);
    setAnswerState('checked');

    const updatedAnswers = {
      ...userAnswers,
      [currentQuestion.id]: answerValue,
    };
    setUserAnswers(updatedAnswers);

    const { isCorrect } = checkAnswer(currentQuestion, answerValue);

    // Nếu trả lời đúng, tự động chuyển sau 1.2s; nếu sai, chờ người dùng đọc đáp án đúng rồi bấm Tiếp
    if (isCorrect) {
      const currentGen = quizGenRef.current;
      advanceTimerRef.current = setTimeout(() => {
        if (quizGenRef.current !== currentGen) return;
        handleNextQuestion(updatedAnswers);
      }, 1200);
    }
  };

  // Chuyển sang câu kế tiếp hoặc hoàn thành (idempotent: 1 câu chỉ advance 1 lần)
  const handleNextQuestion = (answersMap = userAnswers) => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }

    const qId = currentQuestion?.id;
    if (qId && advancedForQuestionRef.current === qId) {
      return;
    }
    if (qId) {
      advancedForQuestionRef.current = qId;
    }

    if (currentIndex + 1 < questions.length) {
      setCurrentIndex((prev) => prev + 1);
      setSelectedOption(null);
      setAnswerState('answering');
    } else {
      // Hoàn thành bài thi
      const evaluated = evaluateQuizResults(questions, answersMap);
      setQuizResults(evaluated);
      setIsFinished(true);

      // Bắn pháo hoa confetti nếu đạt >= 60%
      if (evaluated.percentage >= 60) {
        import('canvas-confetti')
          .then(({ default: confetti }) => {
            confetti({
              particleCount: 80,
              spread: 80,
              ticks: 60,
              origin: { y: 0.55 },
            });
          })
          .catch(() => {});
      }
    }
  };

  // Trống thẻ
  if (!effectiveCards || effectiveCards.length === 0) {
    return (
      <div className="study-mode-container">
        <div className="empty-state-card" style={{ textAlign: 'center', padding: '48px 24px' }}>
          <FileQuestion size={48} color="#939bb4" style={{ marginBottom: 16 }} />
          <h2 style={{ color: 'var(--text-primary)', marginBottom: 8 }}>Học phần chưa có thẻ từ vựng</h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: 20 }}>
            Vui lòng thêm từ vựng vào học phần trước khi bắt đầu làm bài thi kiểm tra.
          </p>
          <button type="button" className="btn btn-secondary" onClick={onBackToLearn}>
            <ArrowLeft size={16} />
            <span>Quay lại học thẻ</span>
          </button>
        </div>
      </div>
    );
  }

  // MÀN HÌNH KẾT QUẢ BÀI THI
  if (isFinished && quizResults) {
    return (
      <div className="study-mode-container quiz-finish-container">
        <div className="spelling-finish-card quiz-results-card">
          <div
            className="resume-icon-badge"
            style={{
              background:
                quizResults.percentage >= 80
                  ? 'rgba(35, 194, 137, 0.15)'
                  : quizResults.percentage >= 60
                  ? 'var(--accent-blue-light)'
                  : 'rgba(255, 114, 91, 0.15)',
              color:
                quizResults.percentage >= 80
                  ? '#23c289'
                  : quizResults.percentage >= 60
                  ? 'var(--accent-blue)'
                  : '#ff725b',
            }}
          >
            {quizResults.percentage >= 80 ? (
              <Trophy size={48} />
            ) : quizResults.percentage >= 60 ? (
              <Award size={48} />
            ) : (
              <AlertCircle size={48} />
            )}
          </div>

          <h2 className="resume-title" style={{ fontSize: 26, fontWeight: 800 }}>
            {quizResults.percentage >= 90
              ? 'Xuất sắc tuyệt đối! 🏆'
              : quizResults.percentage >= 80
              ? 'Kết quả rất tốt! 🌟'
              : quizResults.percentage >= 60
              ? 'Đạt yêu cầu! 👍'
              : 'Cần ôn tập thêm! 💪'}
          </h2>

          <p className="resume-desc" style={{ maxWidth: 520, margin: '8px auto 20px auto' }}>
            Bạn đã hoàn thành bài thi cho bộ từ <strong>{effectiveDeck?.title || set?.title}</strong>.
          </p>

          {/* Metric Stats Pills */}
          <div className="srs-stats-pills-row" style={{ margin: '20px 0 28px 0' }}>
            <div className="srs-stat-pill">
              <span className="pill-label">Điểm số</span>
              <span
                className="pill-val"
                style={{
                  color:
                    quizResults.percentage >= 80
                      ? '#23c289'
                      : quizResults.percentage >= 60
                      ? 'var(--accent-blue)'
                      : '#ff725b',
                  fontSize: 24,
                  fontWeight: 800,
                }}
              >
                {quizResults.percentage}%
              </span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Số câu đúng</span>
              <span className="pill-val text-success">
                {quizResults.correctCount} / {quizResults.total}
              </span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Số câu sai</span>
              <span className="pill-val text-danger">{quizResults.incorrectCount}</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Xếp loại</span>
              <span className="pill-val text-primary">{quizResults.rank}</span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="resume-actions" style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={initQuiz}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 20px' }}
            >
              <RotateCw size={17} />
              <span>Làm lại bài thi</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onBackToLearn}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 20px' }}
            >
              <ArrowLeft size={17} />
              <span>Về Flashcard</span>
            </button>
          </div>

          {/* Review Incorrect Questions Section */}
          {quizResults.incorrectCount > 0 && (
            <div className="quiz-review-section" style={{ marginTop: 36, textAlign: 'left' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 16,
                  borderBottom: '1px solid var(--border-color)',
                  paddingBottom: 8,
                }}
              >
                <AlertCircle size={18} color="#ff725b" />
                <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                  Xem lại {quizResults.incorrectCount} câu trả lời chưa đúng
                </h3>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {quizResults.details
                  .filter((d) => !d.isCorrect)
                  .map((item, idx) => {
                    const q = item.question || {};
                    const headword = q.headword || getTargetSpellingWord(q.card?.term || '') || q.prompt;
                    const rawReviewIpa =
                      fetchedIpaMap[q.card?.id] ||
                      q.card?.ipa ||
                      parseCardTerm(q.card?.term || '')?.inlineIpa ||
                      parseDefinitionContent(q.card?.definition || '', q.card?.term || '')?.ipa ||
                      '';
                    const ipa = sanitizeDisplayIpa(rawReviewIpa, headword);
                    const wrongInfo = explainWrongAnswer(q, item.userAnswer, effectiveCards);
                    const userAns = wrongInfo.userAns || '(Bỏ trống)';
                    const correctAns = wrongInfo.correctAns;
                    const spellingDiff =
                      q.type === 'fill_blank' ? diffSpelling(userAns, correctAns) : null;
                    return (
                    <div
                      key={idx}
                      style={{
                        background: 'var(--bg-main)',
                        border: '1px solid rgba(255, 114, 91, 0.3)',
                        borderRadius: 10,
                        padding: '14px 18px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                          {q.headword || q.prompt}
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            padding: '2px 8px',
                            borderRadius: 12,
                            background: 'rgba(255, 114, 91, 0.15)',
                            color: '#ff725b',
                            fontWeight: 600,
                          }}
                        >
                          {q.type === 'multiple_choice'
                            ? 'Trắc nghiệm'
                            : q.type === 'true_false'
                            ? 'Đúng / Sai'
                            : q.type === 'collocation_cloze'
                            ? 'Cụm từ'
                            : q.type === 'word_family'
                            ? 'Họ từ'
                            : 'Điền từ'}
                        </span>
                      </div>

                      <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 6 }}>
                        {q.subPrompt}
                      </div>

                      {(q.type === 'collocation_cloze' || q.type === 'word_family') && wrongInfo.tfNote && (
                        <div style={{ fontSize: 13, color: 'var(--accent-interactive-text, var(--accent-blue))', fontWeight: 600, marginBottom: 6 }}>
                          👉 {wrongInfo.tfNote}
                        </div>
                      )}

                      {q.type === 'true_false' && q.displayedDefinition && (
                        <div style={{ fontSize: 13, color: 'var(--accent-interactive-text, var(--accent-blue))', fontWeight: 600, marginBottom: 6 }}>
                          👉 {q.displayedDefinition}
                          {wrongInfo.tfNote ? ` — ${wrongInfo.tfNote}` : ''}
                        </div>
                      )}

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                        <div style={{ color: '#ff725b' }}>
                          ✖ Câu trả lời của bạn: <strong>{userAns}{wrongInfo.userExtra ? ` ${wrongInfo.userExtra.trim()}` : ''}</strong>
                        </div>
                        <div style={{ color: '#23c289' }}>
                          ✔ Đáp án chính xác: <strong>{correctAns}</strong>
                        </div>
                        <div style={{ color: 'var(--text-secondary)' }}>
                          {wrongInfo.reason}
                        </div>
                        {spellingDiff && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, marginTop: 2 }} title="So sánh từng ký tự">
                            {spellingDiff.map((t, ti) => (
                              <span
                                key={ti}
                                style={{
                                  padding: '0 3px',
                                  borderRadius: 4,
                                  background:
                                    t.status === 'correct'
                                      ? 'rgba(35, 194, 137, 0.2)'
                                      : 'rgba(255, 114, 91, 0.2)',
                                  color: t.status === 'correct' ? '#23c289' : '#ff725b',
                                  textDecoration: t.status === 'correct' ? 'none' : 'underline',
                                }}
                              >
                                {t.status === 'missing' ? `_${t.expected}` : t.char || t.expected}
                              </span>
                            ))}
                          </div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                          {ipa && (
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{ipa}</span>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleSpeak(headword)}
                            title="Nghe lại phát âm từ này"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 40, padding: '8px 12px', fontSize: 12.5 }}
                          >
                            <span>🔊</span>
                            <span>Nghe lại</span>
                          </button>
                        </div>
                      </div>
                    </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // MÀN HÌNH BÀI KIỂM TRA TỔNG HỢP 4-TRONG-1
  if (isCombinedTestOpen) {
    return (
      <CombinedTestView
        setTitle={effectiveDeck?.title || 'Học phần'}
        cards={effectiveCards}
        onExit={() => setIsCombinedTestOpen(false)}
      />
    );
  }

  // MÀN HÌNH LÀM BÀI THI QUIZ
  const answeredCount = Object.keys(userAnswers || {}).length;
  const progressPercent = questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;

  return (
    <div className="study-mode-container quiz-mode-wrapper">
      {/* Quiz Header Bar */}
      <div
        className="study-mode-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
          width: '100%',
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
          Câu {currentIndex + 1} / {questions.length}
        </span>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setIsCombinedTestOpen(true)}
          title="Thiết lập bài kiểm tra tổng hợp gồm Đúng/Sai, Trắc nghiệm, Ghép thẻ và Tự luận"
        >
          Bài kiểm tra 4 loại
        </button>

        {/* Số câu hỏi — gắn state questionCountChoice có sẵn, lọc các mức >= số thẻ */}
        <select
          value={Math.min(questionCountChoice, effectiveCards.length || 1)}
          onChange={(e) => setQuestionCountChoice(Number(e.target.value))}
          title="Chọn số câu hỏi"
          style={{ maxWidth: 150 }}
          className="lobby-deck-select lobby-deck-select-compact quiz-header-count-select"
        >
          {effectiveCards.length >= 5 && <option value={5}>5 câu</option>}
          {effectiveCards.length >= 10 && <option value={10}>10 câu</option>}
          {effectiveCards.length >= 20 && <option value={20}>20 câu</option>}
          <option value={effectiveCards.length}>Tất cả ({effectiveCards.length})</option>
        </select>
      </div>

      {/* Optional Quiz Type Filter Chips (shows Collocation Cloze & Word Family when available) */}
      {(availableQuizTypes.hasCollocationCloze || availableQuizTypes.hasWordFamily) && (
        <div
          className="quiz-type-filter-row"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            marginBottom: 14,
            alignItems: 'center',
          }}
        >
          {[
            { id: 'mixed', label: 'Hỗn hợp' },
            { id: 'multiple_choice', label: 'Trắc nghiệm' },
            { id: 'fill_blank', label: 'Điền câu' },
            ...(availableQuizTypes.hasCollocationCloze
              ? [{ id: 'collocation_cloze', label: `Cụm từ (${availableQuizTypes.collocationCount})` }]
              : []),
            ...(availableQuizTypes.hasWordFamily
              ? [{ id: 'word_family', label: `Họ từ (${availableQuizTypes.wordFamilyCount})` }]
              : []),
          ].map((chip) => {
            const isActive = activeTypeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                className={`quiz-type-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => setActiveTypeFilter(chip.id)}
                style={{
                  minHeight: 40,
                  padding: '8px 14px',
                  borderRadius: 999,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: isActive ? '1px solid var(--accent-blue)' : '1px solid var(--border-color)',
                  background: isActive ? 'var(--accent-blue)' : 'var(--bg-card)',
                  color: isActive ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Progress Bar Gradient */}
      <div className="test-progress-bar-container" style={{ margin: '8px 0 24px 0' }}>
        <div
          className="test-progress-fill"
          style={{
            width: `${progressPercent}%`,
            background: 'var(--accent-blue)',
            height: 6,
            borderRadius: 3,
            transition: 'width 0.3s ease',
          }}
        />
      </div>

      {/* Main Question Card */}
      {currentQuestion && (
        <div
          className="quiz-question-box"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: 16,
            padding: '32px 24px',
            maxWidth: 680,
            margin: '0 auto',
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.25)',
          }}
        >
          {/* Sub prompt instruction */}
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12, fontWeight: 600 }}>
            {currentQuestion.subPrompt}
          </div>

          {/* Question Prompt Hero */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: 'var(--bg-main)',
              borderRadius: 12,
              padding: '20px 24px',
              marginBottom: 20,
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  color: 'var(--text-primary)',
                  letterSpacing: '-0.3px',
                  lineHeight: 1.4,
                  wordBreak: 'break-word',
                }}
              >
                {currentQuestion.prompt}
              </div>

              {questionIpa &&
                ((currentQuestion.type !== 'fill_blank' && currentQuestion.type !== 'collocation_cloze') ||
                  answerState === 'checked') && (
                <div
                  className="quiz-prompt-ipa"
                  style={{
                    marginTop: 4,
                    fontSize: 15,
                    color: 'var(--text-secondary)',
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    fontWeight: 500,
                  }}
                >
                  {questionIpa}
                </div>
              )}

              {currentQuestion.type === 'true_false' && (
                <div style={{ marginTop: 10, fontSize: 16, color: 'var(--accent-interactive-text, var(--accent-blue))', fontWeight: 600 }}>
                  👉 {currentQuestion.displayedDefinition}
                </div>
              )}

              {currentQuestion.type === 'word_family' && currentQuestion.targetPosLabel && (
                <div style={{ marginTop: 8 }}>
                  <span
                    style={{
                      display: 'inline-block',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '3px 10px',
                      borderRadius: 999,
                      background: 'var(--accent-blue-light)',
                      color: 'var(--accent-interactive-text, var(--accent-blue))',
                    }}
                  >
                    Cần tìm: {currentQuestion.targetPosLabel}
                  </span>
                </div>
              )}

              {currentQuestion.type === 'collocation_cloze' && answerState === 'checked' && currentQuestion.collocation && (
                <div style={{ marginTop: 8, fontSize: 14, color: 'var(--accent-green, #23c289)', fontWeight: 600 }}>
                  ✓ Cụm từ đầy đủ: &ldquo;{currentQuestion.collocation}&rdquo;
                </div>
              )}

              {currentQuestion.type === 'fill_blank' &&
                currentQuestion.hintVi &&
                currentQuestion.card?.example_vi && (
                  <div
                    className="quiz-cloze-hint-vi"
                    style={{ marginTop: 8, fontSize: 14, color: 'var(--text-secondary)', fontWeight: 400, lineHeight: 1.5 }}
                  >
                    {currentQuestion.hintVi}
                  </div>
                )}
            </div>

            {/* Speaker Button */}
            <button
              type="button"
              className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                handleSpeak(currentQuestion.headword || currentQuestion.prompt);
              }}
              onTouchStart={(e) => e.stopPropagation()}
              title="Phát âm tiếng Anh chuẩn"
              style={{
                marginLeft: 16,
                width: 44,
                height: 44,
                borderRadius: '50%',
                background: 'var(--accent-blue-light)',
                color: 'var(--accent-interactive-text, var(--accent-blue))',
                flexShrink: 0,
              }}
            >
              <Volume2 size={22} />
            </button>
          </div>

          {/* Options Grid */}
          <div
            className="quiz-options-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: currentQuestion.type === 'true_false' ? '1fr 1fr' : '1fr',
              gap: 12,
            }}
          >
            {currentQuestion.options.map((opt) => {
              const optVal = opt.text !== undefined ? opt.text : opt.value;
              const isSelected = selectedOption && selectedOption.id === opt.id;
              const isOptionCorrect = opt.isCorrect;

              let btnStyle = {
                background: 'var(--bg-main)',
                border: '1.5px solid var(--border-color)',
                color: 'var(--text-primary)',
              };

              if (answerState === 'checked') {
                if (isOptionCorrect) {
                  // Đáp án đúng luôn sáng Xanh lá
                  btnStyle = {
                    background: 'var(--green-soft, rgba(35, 194, 137, 0.18))',
                    border: '1.5px solid var(--accent-green)',
                    color: 'var(--accent-green)',
                    fontWeight: 700,
                  };
                } else if (isSelected && !isOptionCorrect) {
                  // Đáp án người dùng chọn bị sai sáng Đỏ
                  btnStyle = {
                    background: 'rgba(255, 77, 79, 0.12)',
                    border: '1.5px solid var(--accent-red)',
                    color: 'var(--accent-red)',
                    fontWeight: 700,
                  };
                } else {
                  btnStyle = {
                    ...btnStyle,
                    opacity: 0.5,
                  };
                }
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  className="quiz-option-btn"
                  onClick={() => handleSelectOption(opt)}
                  disabled={answerState === 'checked'}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '16px 20px',
                    borderRadius: 12,
                    fontSize: 15,
                    cursor: answerState === 'checked' ? 'default' : 'pointer',
                    transition: 'all 0.15s ease',
                    textAlign: 'left',
                    lineHeight: 1.4,
                    ...btnStyle,
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>{String(opt.text)}</span>

                  {answerState === 'checked' && isOptionCorrect && (
                    <CheckCircle2 size={18} color="#23c289" style={{ marginLeft: 10, flexShrink: 0 }} />
                  )}
                  {answerState === 'checked' && isSelected && !isOptionCorrect && (
                    <XCircle size={18} color="#ff4d4f" style={{ marginLeft: 10, flexShrink: 0 }} />
                  )}
                </button>
              );
            })}
          </div>

          {/* Giải thích ngay lúc trả lời sai */}
          {checkedWrongInfo && (
            <div
              style={{
                marginTop: 14,
                padding: '12px 16px',
                borderRadius: 10,
                border: '1px solid rgba(255, 114, 91, 0.4)',
                background: 'rgba(255, 114, 91, 0.08)',
                fontSize: 13,
                lineHeight: 1.5,
                color: 'var(--text-primary)',
                animation: 'fadeIn 0.2s ease',
              }}
            >
              <div style={{ fontWeight: 700, color: '#ff725b', marginBottom: 4 }}>
                ⚠ Sai rồi — lý do trực tiếp:
              </div>
              <div>{checkedWrongInfo.reason}</div>
              {checkedWrongInfo.tfNote && (
                <div style={{ marginTop: 4, color: 'var(--accent-blue)', fontWeight: 600 }}>
                  👉 {checkedWrongInfo.tfNote}
                </div>
              )}
            </div>
          )}

          {/* Action Row after answering (Sticky at bottom for quick access) */}
          {answerState === 'checked' && (
            <div
              style={{
                marginTop: 20,
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                animation: 'fadeIn 0.2s ease',
                position: 'sticky',
                bottom: 12,
                zIndex: 10,
                background: 'var(--bg-card, #fff)',
                padding: '8px 0',
              }}
            >
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleNextQuestion()}
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 22px' }}
              >
                <span>{currentIndex + 1 < questions.length ? 'Câu tiếp theo' : 'Xem kết quả'}</span>
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
