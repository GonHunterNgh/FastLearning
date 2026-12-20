import React, { useState, useMemo, useCallback } from 'react';
import {
  Volume2,
  Headphones,
  RotateCcw,
  BookmarkPlus,
  Check,
  Search,
  Puzzle,
  ArrowRight,
  Download,
} from 'lucide-react';
import { playAudio } from '../services/api';
import { playDictionaryAudio, playPhonemeAudio } from '../services/dictionaryApi';
import { cleanTextForTTS } from '../services/termParser';
import { IPA_SECTIONS, MINIMAL_PAIRS } from '../services/ipaPhonemeData';
import { CHUNKING_TOPICS } from '../services/chunkingCatalogData';

function speakText(text) {
  const cleaned = cleanTextForTTS(text);
  if (!cleaned) return;
  playAudio(cleaned).catch(() => {});
}

function speakIpaWord(text, ipa = '') {
  const cleaned = cleanTextForTTS(text);
  if (!cleaned) return;
  playDictionaryAudio(cleaned, { accent: 'uk', ipa }).catch(() => {});
}

function pickRandomTargetSide() {
  return Math.random() < 0.5 ? 'A' : 'B';
}

function buildDeterministicOrder(length, seed) {
  const indices = Array.from({ length }, (_, i) => i);
  if (length <= 1) return indices;
  for (let i = length - 1; i > 0; i -= 1) {
    const j = (seed * 7 + i * 3 + 1) % (i + 1);
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  const unchanged = indices.every((v, i) => v === i);
  if (unchanged) {
    const first = indices[0];
    indices[0] = indices[length - 1];
    indices[length - 1] = first;
  }
  return indices;
}

function toChunkCardEntry(item) {
  return {
    lemma_id: `chunk-${item.id}`,
    word: item.phrase,
    pos: item.pos || 'phrase',
    ipa: item.ipa || '',
    short_meaning_vi: item.meaningVi || '',
    meaning_vi: item.meaningVi || '',
    meaning_en: '',
    note_vi: item.usageNoteVi || '',
    example_en: item.exampleEn || item.chunks.join(' '),
    example_vi: item.exampleVi || '',
    collocations: [item.phrase],
  };
}

function IpaLabPanel({ onLookupWord }) {
  const [activePhoneme, setActivePhoneme] = useState(IPA_SECTIONS[0].items[0]);
  const [pairIdx, setPairIdx] = useState(0);
  const [targetSide, setTargetSide] = useState(() => pickRandomTargetSide());
  const [pickedSide, setPickedSide] = useState(null);
  const [score, setScore] = useState({ correct: 0, total: 0, streak: 0 });

  const currentPair = MINIMAL_PAIRS[pairIdx % MINIMAL_PAIRS.length];

  const handleSelectPhoneme = useCallback((phoneme) => {
    setActivePhoneme(phoneme);
    playPhonemeAudio(phoneme.id).catch(() => {});
  }, []);

  const handlePlaySecret = useCallback(() => {
    const secretWord = targetSide === 'A' ? currentPair.wordA : currentPair.wordB;
    const secretIpa = targetSide === 'A' ? currentPair.ipaA : currentPair.ipaB;
    speakIpaWord(secretWord, secretIpa);
  }, [currentPair, targetSide]);

  const handlePickChoice = useCallback((side) => {
    if (pickedSide !== null) return;
    setPickedSide(side);
    const isCorrect = side === targetSide;
    setScore((prev) => ({
      correct: prev.correct + (isCorrect ? 1 : 0),
      total: prev.total + 1,
      streak: isCorrect ? prev.streak + 1 : 0,
    }));
  }, [pickedSide, targetSide]);

  const handleNextPair = useCallback(() => {
    const nextIdx = (pairIdx + 1) % MINIMAL_PAIRS.length;
    setPairIdx(nextIdx);
    setPickedSide(null);
    setTargetSide(pickRandomTargetSide());
  }, [pairIdx]);

  const isAnswerCorrect = pickedSide !== null && pickedSide === targetSide;

  return (
    <div className="plab-stack" data-testid="ipa-lab-panel">
      <section className="dict-card plab-card" aria-label="Bảng 44 âm IPA tiếng Anh">
        <div className="plab-head">
          <div>
            <h2 className="plab-title">Bảng 44 âm IPA tương tác</h2>
            <p className="plab-subtitle">
              Chạm vào bất kỳ âm nào để nghe mẫu, xem khẩu hình miệng tiếng Việt và 3 từ luyện tập.
            </p>
          </div>
          <span className="dict-cefr-pill">44 âm chuẩn</span>
        </div>

        {activePhoneme && (
          <div className="plab-detail-strip" role="region" aria-label={`Chi tiết âm ${activePhoneme.symbol}`}>
            <div className="plab-detail-main">
              <div className="plab-detail-symbol-row">
                <span className="plab-detail-symbol">/{activePhoneme.symbol}/</span>
                {activePhoneme.voicing && (
                  <span className={`plab-voice-badge ${activePhoneme.voicing === 'voiced' ? 'is-voiced' : 'is-voiceless'}`}>
                    {activePhoneme.voicing === 'voiced' ? 'Hữu thanh' : 'Vô thanh'}
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm plab-action-btn"
                  onClick={() => playPhonemeAudio(activePhoneme.id)}
                >
                  <Volume2 size={15} />
                  <span>Nghe âm /{activePhoneme.symbol}/</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm plab-action-btn"
                  onClick={() => speakIpaWord(activePhoneme.exampleWord, activePhoneme.ipa)}
                >
                  <Volume2 size={15} />
                  <span>Nghe “{activePhoneme.exampleWord}” ({activePhoneme.ipa})</span>
                </button>
              </div>
              <p className="plab-detail-cue">{activePhoneme.mouthCueVi}</p>
              <p className="plab-detail-tip">{activePhoneme.vnTipVi}</p>
            </div>
            <div className="plab-practice-row">
              {activePhoneme.practiceWords.map((pw) => (
                <div key={`${activePhoneme.id}-${pw.word}`} className="plab-practice-chip">
                  <span className="plab-pos-label">{pw.position}</span>
                  <button
                    type="button"
                    className="plab-practice-play"
                    aria-label={`Nghe từ ${pw.word}`}
                    onClick={() => speakIpaWord(pw.word, pw.word === activePhoneme.exampleWord ? activePhoneme.ipa : '')}
                  >
                    <Volume2 size={14} />
                    <strong>{pw.word}</strong>
                  </button>
                  {onLookupWord && (
                    <button
                      type="button"
                      className="plab-lookup-btn"
                      aria-label={`Tra từ ${pw.word}`}
                      onClick={() => onLookupWord(pw.word)}
                    >
                      <Search size={13} />
                      <span>Tra từ này</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="plab-sections">
          {IPA_SECTIONS.map((section) => (
            <div key={section.id} className="plab-section">
              <div className="plab-section-head">
                <h3 className="plab-section-title">{section.title}</h3>
                <span className="plab-section-sub">{section.subtitle}</span>
              </div>
              <div className="plab-ipa-grid">
                {section.items.map((item) => {
                  const isActive = activePhoneme?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`plab-ipa-tile ${isActive ? 'is-active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => handleSelectPhoneme(item)}
                    >
                      <span className="plab-tile-top">
                        <span className="plab-tile-symbol">/{item.symbol}/</span>
                        {item.voicing && (
                          <span className={`plab-tile-voice ${item.voicing === 'voiced' ? 'is-voiced' : 'is-voiceless'}`}>
                            {item.voicing === 'voiced' ? 'Hữu thanh' : 'Vô thanh'}
                          </span>
                        )}
                      </span>
                      <span className="plab-tile-word">
                        {item.exampleParts[0]}
                        <strong>{item.exampleParts[1]}</strong>
                        {item.exampleParts[2]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="dict-card plab-card" aria-label="Đố tai nghe cặp âm dễ nhầm">
        <div className="plab-head">
          <div>
            <h2 className="plab-title">🎧 Đố tai nghe Cặp âm ({MINIMAL_PAIRS.length} cặp)</h2>
            <p className="plab-subtitle">
              Cặp hiện tại: <strong>{currentPair.contrast}</strong> · {currentPair.category}
            </p>
          </div>
          <div className="plab-score-row">
            <span className="dict-pos-pill">Đúng {score.correct}/{score.total}</span>
            <span className="dict-cefr-pill">Chuỗi {score.streak}</span>
          </div>
        </div>

        <div className="plab-quiz-box">
          <div className="plab-quiz-controls">
            <button type="button" className="btn btn-primary plab-primary-pill" onClick={handlePlaySecret}>
              <Headphones size={17} />
              <span>Nghe từ bí mật</span>
            </button>
            <button type="button" className="btn btn-secondary plab-compare-btn" onClick={() => speakIpaWord(currentPair.wordA, currentPair.ipaA)}>
              <Volume2 size={15} />
              <span>Nghe A ({currentPair.wordA})</span>
            </button>
            <button type="button" className="btn btn-secondary plab-compare-btn" onClick={() => speakIpaWord(currentPair.wordB, currentPair.ipaB)}>
              <Volume2 size={15} />
              <span>Nghe B ({currentPair.wordB})</span>
            </button>
          </div>

          <div className="plab-choice-grid">
            {['A', 'B'].map((side) => {
              const word = side === 'A' ? currentPair.wordA : currentPair.wordB;
              const ipa = side === 'A' ? currentPair.ipaA : currentPair.ipaB;
              const meaning = side === 'A' ? currentPair.meaningA : currentPair.meaningB;
              const stateCls = pickedSide === null
                ? ''
                : side === targetSide
                  ? 'is-correct'
                  : side === pickedSide
                    ? 'is-wrong'
                    : '';
              return (
                <button
                  key={side}
                  type="button"
                  className={`plab-choice-btn ${stateCls}`}
                  disabled={pickedSide !== null}
                  onClick={() => handlePickChoice(side)}
                >
                  <span className="plab-choice-tag">{side}</span>
                  <span className="plab-choice-main">
                    <strong>{word}</strong>
                    {pickedSide !== null && <span className="plab-choice-ipa">{ipa} · {meaning}</span>}
                  </span>
                </button>
              );
            })}
          </div>

          {pickedSide !== null && (
            <div className={`plab-feedback ${isAnswerCorrect ? 'is-correct' : 'is-wrong'}`} role="status">
              <p className="plab-feedback-title">
                {isAnswerCorrect
                  ? `Chính xác! Từ bí mật là “${targetSide === 'A' ? currentPair.wordA : currentPair.wordB}”.`
                  : `Chưa đúng. Từ bí mật là “${targetSide === 'A' ? currentPair.wordA : currentPair.wordB}”.`}
              </p>
              <p className="plab-feedback-diff">{currentPair.diffVi}</p>
              <button type="button" className="btn btn-primary btn-sm plab-action-btn" onClick={handleNextPair}>
                <span>Câu tiếp theo</span>
                <ArrowRight size={15} />
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function ChunkDrillCard({ item, onNext }) {
  const order = useMemo(
    () => buildDeterministicOrder(item.chunks.length, item.id.charCodeAt(item.id.length - 1)),
    [item.id, item.chunks.length]
  );
  const [selected, setSelected] = useState([]);

  const available = order.filter((idx) => !selected.includes(idx));
  const isComplete = selected.length === item.chunks.length;
  const isCorrect = isComplete && selected.every((origIdx, pos) => origIdx === pos);

  const handleToggle = (origIdx) => {
    setSelected((prev) => (prev.includes(origIdx) ? prev.filter((x) => x !== origIdx) : [...prev, origIdx]));
  };

  return (
    <div className="plab-drill-card">
      <div className="plab-drill-top">
        <span className="dict-cefr-pill">{item.cefr}</span>
        <span className="plab-drill-meaning">{item.meaningVi}</span>
        <button
          type="button"
          className="dict-speak-btn"
          aria-label={`Nghe câu mẫu của ${item.phrase}`}
          onClick={() => speakText(item.exampleEn)}
        >
          <Volume2 size={16} />
        </button>
      </div>

      <div className="plab-drill-answer" aria-live="polite">
        {selected.length === 0 ? (
          <span className="plab-drill-placeholder">Chạm các cụm bên dưới theo đúng thứ tự câu...</span>
        ) : (
          selected.map((origIdx) => (
            <button
              key={`sel-${origIdx}`}
              type="button"
              className="plab-chunk-block is-picked"
              onClick={() => handleToggle(origIdx)}
            >
              {item.chunks[origIdx]}
            </button>
          ))
        )}
      </div>

      <div className="plab-drill-bank">
        {available.map((origIdx) => (
          <button
            key={`bank-${origIdx}`}
            type="button"
            className="plab-chunk-block is-bank"
            onClick={() => handleToggle(origIdx)}
          >
            {item.chunks[origIdx]}
          </button>
        ))}
      </div>

      {isComplete && (
        <div className={`plab-feedback ${isCorrect ? 'is-correct' : 'is-wrong'}`} role="status">
          <p className="plab-feedback-title">
            {isCorrect ? 'Chính xác! Bạn đã ghép đúng nhịp cụm từ.' : 'Thứ tự chưa khớp. Thử nghe lại và xếp lại nhé.'}
          </p>
          <p className="plab-feedback-diff">{item.exampleEn} · {item.exampleVi}</p>
        </div>
      )}

      <div className="plab-drill-actions">
        <button type="button" className="btn btn-secondary btn-sm plab-action-btn" onClick={() => setSelected([])}>
          <RotateCcw size={14} />
          <span>Làm lại</span>
        </button>
        <button type="button" className="btn btn-primary btn-sm plab-action-btn" onClick={onNext}>
          <span>Câu tiếp</span>
          <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}

function ChunkingStudioPanel({ sets = [], onAddCardToSet, onSaveChunkBatch }) {
  const [topicId, setTopicId] = useState(CHUNKING_TOPICS[0].id);
  const [selectedSetId, setSelectedSetId] = useState(sets[0]?.id || '');
  const [savedIds, setSavedIds] = useState(() => new Set());
  const [drillMode, setDrillMode] = useState(false);
  const [drillIdx, setDrillIdx] = useState(0);

  const activeTopic = CHUNKING_TOPICS.find((t) => t.id === topicId) || CHUNKING_TOPICS[0];
  const targetSetId = selectedSetId || sets[0]?.id || '';

  const handleSaveOne = (item) => {
    if (!onAddCardToSet) return;
    const entry = toChunkCardEntry(item);
    const ok = onAddCardToSet(targetSetId, entry);
    if (ok) {
      setSavedIds((prev) => {
        const next = new Set(prev);
        next.add(`${targetSetId}:${item.id}`);
        return next;
      });
    }
  };

  const handleSaveTopic = () => {
    const entries = activeTopic.items.map(toChunkCardEntry);
    if (onSaveChunkBatch) {
      const addedCount = onSaveChunkBatch(targetSetId, entries, activeTopic.label);
      if (addedCount > 0) {
        setSavedIds((prev) => {
          const next = new Set(prev);
          for (const item of activeTopic.items) {
            next.add(`${targetSetId}:${item.id}`);
          }
          return next;
        });
      }
      return;
    }
    if (!onAddCardToSet) return;
    for (const item of activeTopic.items) {
      handleSaveOne(item);
    }
  };

  const drillItem = activeTopic.items[drillIdx % activeTopic.items.length];

  return (
    <div className="plab-stack" data-testid="chunking-studio-panel">
      <section className="dict-card plab-card">
        <div className="plab-head">
          <div>
            <h2 className="plab-title">Cụm từ &amp; Chunking Studio</h2>
            <p className="plab-subtitle">{activeTopic.description}</p>
          </div>
          <div className="plab-toolbar-actions">
            <button
              type="button"
              className={`btn btn-sm plab-action-btn ${drillMode ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={drillMode}
              onClick={() => {
                setDrillMode((v) => !v);
                setDrillIdx(0);
              }}
            >
              <Puzzle size={15} />
              <span>Luyện ghép cụm</span>
            </button>
          </div>
        </div>

        <div className="plab-topic-row" role="tablist" aria-label="Chọn chủ đề cụm từ">
          {CHUNKING_TOPICS.map((topic) => (
            <button
              key={topic.id}
              type="button"
              role="tab"
              aria-selected={topic.id === activeTopic.id}
              className={`plab-topic-pill ${topic.id === activeTopic.id ? 'is-active' : ''}`}
              onClick={() => {
                setTopicId(topic.id);
                setDrillIdx(0);
              }}
            >
              {topic.label}
            </button>
          ))}
        </div>

        {sets.length > 0 && (
          <div className="plab-save-bar">
            {sets.length > 1 && (
              <label className="plab-set-picker">
                <span>Lưu vào bộ:</span>
                <select
                  className="dict-set-select"
                  value={targetSetId}
                  onChange={(e) => setSelectedSetId(e.target.value)}
                >
                  {sets.map((s) => (
                    <option key={s.id} value={s.id}>{s.title}</option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="btn btn-secondary btn-sm plab-action-btn" onClick={handleSaveTopic}>
              <Download size={15} />
              <span>Lưu cả chủ đề ({activeTopic.items.length} cụm)</span>
            </button>
          </div>
        )}
      </section>

      {drillMode ? (
        <section className="dict-card plab-card">
          <div className="plab-head">
            <h3 className="plab-section-title">
              Ghép cụm {drillIdx + 1}/{activeTopic.items.length}: {activeTopic.label}
            </h3>
          </div>
          <ChunkDrillCard
            key={drillItem.id}
            item={drillItem}
            onNext={() => setDrillIdx((i) => (i + 1) % activeTopic.items.length)}
          />
        </section>
      ) : (
        <div className="plab-chunk-grid">
          {activeTopic.items.map((item) => {
            const isSaved = savedIds.has(`${targetSetId}:${item.id}`);
            return (
              <article key={item.id} className="dict-card plab-chunk-card">
                <div className="plab-chunk-head">
                  <div className="plab-chunk-badges">
                    <span className="dict-cefr-pill">{item.cefr}</span>
                    <span className="dict-pos-pill">{item.pos}</span>
                    <span className="dict-ipa-inline">{item.ipa}</span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm plab-action-btn ${isSaved ? 'btn-secondary' : 'btn-ghost'}`}
                    onClick={() => handleSaveOne(item)}
                  >
                    {isSaved ? <Check size={14} /> : <BookmarkPlus size={14} />}
                    <span>{isSaved ? 'Đã lưu' : '+ Lưu cụm'}</span>
                  </button>
                </div>

                <div className="plab-chunk-sentence" aria-label="Câu chia theo cụm nhịp">
                  {item.chunks.map((segment, segIdx) => (
                    <span
                      key={`${item.id}-seg-${segIdx}`}
                      className={`plab-chunk-block ${segIdx === item.highlightIndex ? 'is-highlight' : ''}`}
                    >
                      {segment}
                    </span>
                  ))}
                </div>

                <p className="plab-chunk-meaning">
                  <strong>{item.phrase}</strong> · {item.meaningVi}
                </p>
                <p className="plab-chunk-example-vi">{item.exampleVi}</p>
                <p className="plab-chunk-note">{item.usageNoteVi}</p>

                <div className="plab-chunk-audio">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm plab-action-btn"
                    onClick={() => speakText(item.phrase)}
                  >
                    <Volume2 size={14} />
                    <span>Nghe cụm</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm plab-action-btn"
                    onClick={() => speakText(item.exampleEn)}
                  >
                    <Volume2 size={14} />
                    <span>Nghe cả câu</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function PronunciationLabView({
  mode = 'ipa',
  sets = [],
  onLookupWord,
  onAddCardToSet,
  onSaveChunkBatch,
}) {
  if (mode === 'chunking') {
    return (
      <ChunkingStudioPanel
        sets={sets}
        onAddCardToSet={onAddCardToSet}
        onSaveChunkBatch={onSaveChunkBatch}
      />
    );
  }
  return <IpaLabPanel onLookupWord={onLookupWord} />;
}
