import React, { useState, useMemo } from 'react';
import { ClipboardList, CheckCircle2, XCircle, RotateCw, ArrowLeft, Settings2 } from 'lucide-react';
import { generateCombinedTest, gradeCombinedTest } from '../services/combinedTestEngine.js';

const TYPE_TOGGLES = [
  { key: 'trueFalse', label: 'Đúng/Sai' },
  { key: 'multipleChoice', label: 'Trắc nghiệm' },
  { key: 'matching', label: 'Ghép thẻ' },
  { key: 'written', label: 'Tự luận' },
];

export default function CombinedTestView({ setTitle = 'Học phần', cards = [], onExit }) {
  const maxQ = Math.max(1, cards.length);
  const [phase, setPhase] = useState('setup'); // 'setup' | 'taking' | 'result'
  const [questionCount, setQuestionCount] = useState(() => Math.min(20, maxQ));
  const [answerWith, setAnswerWith] = useState('both'); // 'both' | 'term' | 'definition'
  const [enabledTypes, setEnabledTypes] = useState({
    trueFalse: true,
    multipleChoice: true,
    matching: true,
    written: true,
  });

  const [paper, setPaper] = useState(null);
  const [answers, setAnswers] = useState({});
  const [graded, setGraded] = useState(null);

  const toggleType = (key) => {
    setEnabledTypes((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      // Ensure at least 1 type remains enabled
      if (!Object.values(next).some(Boolean)) return prev;
      return next;
    });
  };

  const handleStartTest = () => {
    const safeCount = Math.max(1, Math.min(Number(questionCount) || 1, maxQ));
    const generated = generateCombinedTest(cards, {
      questionCount: safeCount,
      answerWith,
      types: enabledTypes,
    });
    setPaper(generated);
    setAnswers({});
    setGraded(null);
    setPhase('taking');
  };

  const handleSubmit = () => {
    if (!paper) return;
    setGraded(gradeCombinedTest(paper, answers));
    setPhase('result');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const detailById = useMemo(() => {
    const map = new Map();
    if (graded?.details) {
      graded.details.forEach((d) => map.set(d.id, d));
    }
    return map;
  }, [graded]);

  const answeredCount = useMemo(() => {
    return Object.values(answers).filter((v) => v !== '' && v !== null && v !== undefined).length;
  }, [answers]);

  if (phase === 'setup') {
    return (
      <div className="ctest-shell">
        <div className="ctest-setup-card">
          <div className="ctest-setup-head">
            <div>
              <div className="ctest-setup-eyebrow">{setTitle}</div>
              <h2 className="ctest-setup-title">Thiết lập bài kiểm tra</h2>
            </div>
            <div className="ctest-setup-icon" aria-hidden="true">
              <ClipboardList size={24} />
            </div>
          </div>

          <div className="ctest-row">
            <label htmlFor="ctest-count-input" className="ctest-row-label">
              Câu hỏi <span className="ctest-row-sub">(tối đa {maxQ})</span>
            </label>
            <input
              id="ctest-count-input"
              type="number"
              min={1}
              max={maxQ}
              value={questionCount}
              onChange={(e) => setQuestionCount(e.target.value)}
              onBlur={() => setQuestionCount((v) => Math.max(1, Math.min(Number(v) || 1, maxQ)))}
              className="form-input ctest-count-input"
            />
          </div>

          <div className="ctest-row">
            <label htmlFor="ctest-answer-with" className="ctest-row-label">Trả lời bằng</label>
            <select
              id="ctest-answer-with"
              value={answerWith}
              onChange={(e) => setAnswerWith(e.target.value)}
              className="form-select ctest-select"
            >
              <option value="both">Cả hai</option>
              <option value="definition">Tiếng Việt</option>
              <option value="term">Tiếng Anh</option>
            </select>
          </div>

          <div className="ctest-divider" />

          <div className="ctest-toggles">
            {TYPE_TOGGLES.map((t) => {
              const checked = Boolean(enabledTypes[t.key]);
              return (
                <div key={t.key} className="ctest-row ctest-toggle-row">
                  <span className="ctest-row-label">{t.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    aria-label={t.label}
                    className={`ctest-switch ${checked ? 'is-on' : ''}`}
                    onClick={() => toggleType(t.key)}
                  >
                    <span className="ctest-switch-thumb" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="ctest-setup-footer">
            {onExit && (
              <button type="button" className="btn btn-ghost" onClick={onExit}>
                <ArrowLeft size={16} />
                <span>Quay lại</span>
              </button>
            )}
            <button type="button" className="btn btn-primary ctest-start-btn" onClick={handleStartTest}>
              Bắt đầu làm kiểm tra
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isResult = phase === 'result';

  return (
    <div className="ctest-shell ctest-paper-shell">
      <div className="ctest-paper-topbar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPhase('setup')}>
          <Settings2 size={15} />
          <span>Thiết lập lại</span>
        </button>
        <div className="ctest-progress-pill">
          {isResult
            ? `Điểm: ${graded.correctCount}/${graded.total} (${graded.scorePercent}%)`
            : `Đã trả lời ${answeredCount}/${paper.totalQuestions}`}
        </div>
      </div>

      {isResult && graded && (
        <div className="ctest-result-banner">
          <div className="ctest-score-circle">{graded.scorePercent}%</div>
          <div className="ctest-result-info">
            <h3>Kết quả bài kiểm tra</h3>
            <p>
              Đúng <strong>{graded.correctCount}</strong> / {graded.total} câu
              {graded.wrongCount > 0 ? ` • Cần ôn lại ${graded.wrongCount} câu` : ' • Xuất sắc!'}
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleStartTest}>
            <RotateCw size={15} />
            <span>Làm bài mới</span>
          </button>
        </div>
      )}

      {/* 1. Đúng / Sai */}
      {paper.sections.trueFalse.length > 0 && (
        <section className="ctest-section">
          <h3 className="ctest-section-title">Phần Đúng / Sai</h3>
          {paper.sections.trueFalse.map((q) => {
            const val = answers[q.id];
            const res = detailById.get(q.id);
            return (
              <div key={q.id} className={`ctest-q-card ${isResult ? (res?.isCorrect ? 'is-correct' : 'is-wrong') : ''}`}>
                <div className="ctest-q-meta">Câu {q.number} / {paper.totalQuestions}</div>
                <div className="ctest-tf-pair">
                  <div>
                    <div className="ctest-q-sublabel">Thuật ngữ</div>
                    <div className="ctest-q-prompt">{q.prompt}</div>
                  </div>
                  <div>
                    <div className="ctest-q-sublabel">Định nghĩa</div>
                    <div className="ctest-q-prompt">{q.shownAnswer}</div>
                  </div>
                </div>
                <div className="ctest-tf-actions">
                  {[true, false].map((boolOpt) => (
                    <button
                      key={String(boolOpt)}
                      type="button"
                      disabled={isResult}
                      className={`ctest-opt-btn ${val === boolOpt ? 'is-selected' : ''}`}
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: boolOpt }))}
                    >
                      {boolOpt ? 'Đúng' : 'Sai'}
                    </button>
                  ))}
                </div>
                {isResult && !res?.isCorrect && (
                  <div className="ctest-feedback-wrong">
                    <XCircle size={15} />
                    <span>Đáp án đúng: <strong>{q.correctAnswer ? 'Đúng' : 'Sai'}</strong> ({q.expectedText})</span>
                  </div>
                )}
                {isResult && res?.isCorrect && (
                  <div className="ctest-feedback-ok"><CheckCircle2 size={15} /><span>Chính xác</span></div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* 2. Trắc nghiệm */}
      {paper.sections.multipleChoice.length > 0 && (
        <section className="ctest-section">
          <h3 className="ctest-section-title">Phần Trắc nghiệm</h3>
          {paper.sections.multipleChoice.map((q) => {
            const val = answers[q.id];
            const res = detailById.get(q.id);
            return (
              <div key={q.id} className={`ctest-q-card ${isResult ? (res?.isCorrect ? 'is-correct' : 'is-wrong') : ''}`}>
                <div className="ctest-q-meta">Câu {q.number} / {paper.totalQuestions}</div>
                <div className="ctest-q-prompt">{q.prompt}</div>
                <div className="ctest-mc-grid">
                  {q.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      disabled={isResult}
                      className={`ctest-opt-btn ${val === opt ? 'is-selected' : ''} ${isResult && opt === q.correctAnswer ? 'is-answer-key' : ''}`}
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                {isResult && !res?.isCorrect && (
                  <div className="ctest-feedback-wrong">
                    <XCircle size={15} />
                    <span>Đáp án đúng: <strong>{q.correctAnswer}</strong></span>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* 3. Ghép thẻ */}
      {paper.sections.matching.length > 0 && (
        <section className="ctest-section">
          <h3 className="ctest-section-title">Phần Ghép thẻ</h3>
          <div className="ctest-q-card">
            <div className="ctest-match-list">
              {paper.sections.matching.map((q) => {
                const val = answers[q.id] || '';
                const res = detailById.get(q.id);
                return (
                  <div key={q.id} className={`ctest-match-row ${isResult ? (res?.isCorrect ? 'is-correct' : 'is-wrong') : ''}`}>
                    <div className="ctest-match-term">
                      <span className="ctest-q-meta">#{q.number}</span>
                      <strong>{q.prompt}</strong>
                    </div>
                    <select
                      disabled={isResult}
                      value={val}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      className="form-select ctest-match-select"
                    >
                      <option value="">-- Chọn nghĩa khớp --</option>
                      {paper.matchingChoices.map((ch) => (
                        <option key={ch.choiceId} value={ch.choiceId}>
                          {ch.letter}. {ch.text}
                        </option>
                      ))}
                    </select>
                    {isResult && !res?.isCorrect && (
                      <div className="ctest-feedback-wrong">
                        <XCircle size={14} />
                        <span>Đúng: {q.expectedText}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* 4. Tự luận */}
      {paper.sections.written.length > 0 && (
        <section className="ctest-section">
          <h3 className="ctest-section-title">Phần Tự luận</h3>
          {paper.sections.written.map((q) => {
            const val = answers[q.id] || '';
            const res = detailById.get(q.id);
            return (
              <div key={q.id} className={`ctest-q-card ${isResult ? (res?.isCorrect ? 'is-correct' : 'is-wrong') : ''}`}>
                <div className="ctest-q-meta">Câu {q.number} / {paper.totalQuestions}</div>
                <div className="ctest-q-prompt">{q.prompt}</div>
                <input
                  type="text"
                  disabled={isResult}
                  value={val}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder={q.placeholder}
                  className="form-input ctest-written-input"
                />
                {isResult && !res?.isCorrect && (
                  <div className="ctest-feedback-wrong">
                    <XCircle size={15} />
                    <span>Đáp án đúng: <strong>{q.correctAnswer}</strong></span>
                  </div>
                )}
                {isResult && res?.isCorrect && (
                  <div className="ctest-feedback-ok"><CheckCircle2 size={15} /><span>Chính xác</span></div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {!isResult && (
        <div className="ctest-submit-bar">
          <button type="button" className="btn btn-primary btn-lg" onClick={handleSubmit}>
            Nộp bài kiểm tra ({answeredCount}/{paper.totalQuestions})
          </button>
        </div>
      )}
    </div>
  );
}
