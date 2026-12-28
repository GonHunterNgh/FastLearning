import React, { useState, useEffect, useRef, useCallback, useId } from 'react';
import {
  Search,
  Volume2,
  GitCompareArrows,
  Shuffle,
  BookmarkPlus,
  Check,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  lookupDictionaryWord,
  suggestDictionaryWords,
  fetchRandomDictionaryWords,
  playDictionaryAudio,
} from '../services/dictionaryApi';
import {
  isUsUkVariant,
  synthesizeInflectionIpa,
  isHeteronym,
} from '../../../shared/linguistics.js';
import { toast } from '../services/toast';
import { extractWordFamily, extractDualIpa } from '../services/morphologyHelper';
import PronunciationLabView from './PronunciationLabView';

const DICT_SUBTABS = [
  { id: 'lookup', label: 'Tra từ điển' },
  { id: 'ipa', label: 'Bảng 44 âm IPA & Cặp âm' },
  { id: 'chunking', label: 'Cụm từ (Chunking)' },
];

const WORD_FAMILY_GROUPS = [
  { key: 'noun', badge: 'N' },
  { key: 'verb', badge: 'V' },
  { key: 'adj', badge: 'ADJ' },
  { key: 'adv', badge: 'ADV' },
  { key: 'other', badge: 'KHÁC' },
];

const SOURCE_BADGES = {
  curated: { label: 'Chuẩn từ điển', cls: 'dict-badge-curated', title: 'Mục từ đã biên soạn và kiểm duyệt.' },
  base_ai_verified: { label: 'Chuẩn từ điển', cls: 'dict-badge-verified', title: 'Mục từ đã kiểm tra đầy đủ nghĩa và ví dụ.' },
  ai_verified: { label: 'Đã kiểm tra', cls: 'dict-badge-verified', title: 'Mục từ đã kiểm tra nghĩa và ví dụ.' },
  base_ai: { label: 'Từ điển QuizFast', cls: 'dict-badge-base', title: 'Mục từ kèm ví dụ và cụm từ gợi ý.' },
  base: { label: 'Từ điển QuizFast', cls: 'dict-badge-base', title: 'Dữ liệu từ kho từ điển QuizFast.' },
  ai: { label: 'Gợi ý mở rộng', cls: 'dict-badge-ai', title: 'Mục từ bổ sung tham khảo.' },
  fallback: { label: 'Tra trực tuyến', cls: 'dict-badge-fallback', title: 'Dữ liệu tra trực tuyến ngoài kho chính.' },
};

const REGISTER_LABELS = {
  formal: 'Trang trọng',
  informal: 'Thân mật',
  slang: 'Tiếng lóng',
  academic: 'Học thuật',
  literary: 'Văn chương',
  spoken: 'Văn nói',
  technical: 'Chuyên ngành',
  humorous: 'Hài hước',
  dated: 'Cổ / ít dùng',
  'old-fashioned': 'Cổ / ít dùng',
  vulgar: 'Thô tục',
  offensive: 'Xúc phạm',
  derogatory: 'Miệt thị',
};

function formatRegisterLabel(raw) {
  return String(raw || '')
    .split(',')
    .map((part) => {
      const key = part.trim().toLowerCase();
      return REGISTER_LABELS[key] || part.trim();
    })
    .filter(Boolean)
    .join(', ');
}

const POS_LABELS = {
  n: 'Danh từ',
  v: 'Động từ',
  adj: 'Tính từ',
  adv: 'Trạng từ',
  prep: 'Giới từ',
  conj: 'Liên từ',
  pron: 'Đại từ',
  det: 'Hạn định từ',
  interj: 'Thán từ',
  phrase: 'Cụm từ',
};

const TRAILING_POS_PAREN_RE = /\s*\(\s*(?:n|v|adj|adv|prep|conj|pron|det|art|interj|phr\s*v|phrase|idiom|noun|verb|adjective|adverb|preposition)\.?[^)]*\)\s*$/i;

function cleanRelatedTerm(raw) {
  return String(raw || '').replace(TRAILING_POS_PAREN_RE, '').trim();
}

export function parseDictionaryDeepLink(pathname = '', search = '') {
  const pathStr = String(pathname || '').trim();
  if (pathStr.startsWith('/tu-dien/')) {
    const rawSlug = pathStr.slice('/tu-dien/'.length).replace(/\/+$/, '');
    if (rawSlug) {
      try {
        const decoded = decodeURIComponent(rawSlug).trim();
        if (decoded) return decoded;
      } catch {
        if (rawSlug.trim()) return rawSlug.trim();
      }
    }
  }
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const q = (params.get('q') || params.get('word') || params.get('term') || '').trim();
      if (q) return q;
    } catch {}
  }
  return '';
}

function syncDictionaryUrl(word) {
  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
    return;
  }
  const clean = String(word || '').trim();
  if (!clean) return;
  try {
    const pathname = window.location.pathname || '/';
    const hash = window.location.hash || '';
    const encoded = encodeURIComponent(clean);
    if (pathname === '/tu-dien' || pathname.startsWith('/tu-dien/')) {
      window.history.replaceState(window.history.state, '', `/tu-dien/${encoded}${hash}`);
    } else {
      const params = new URLSearchParams(window.location.search || '');
      params.set('tab', 'dictionary');
      params.set('q', clean);
      window.history.replaceState(window.history.state, '', `${pathname}?${params.toString()}${hash}`);
    }
  } catch {}
}

function DictionarySearchBox({ onSelectTerm, placeholder = 'Tra từ tiếng Anh (VD: acquire, record, ubiquitous)...', initialValue = '' }) {
  const [query, setQuery] = useState(initialValue);
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const seqRef = useRef(0);
  const timerRef = useRef(null);
  const blurTimerRef = useRef(null);
  const listboxId = useId();

  useEffect(() => {
    setQuery(initialValue);
  }, [initialValue]);

  const fetchSuggestions = useCallback((val) => {
    clearTimeout(timerRef.current);
    const trimmed = val.trim();
    if (!trimmed) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    timerRef.current = setTimeout(async () => {
      const seq = ++seqRef.current;
      const items = await suggestDictionaryWords(trimmed, 8);
      if (seq !== seqRef.current) return;
      setSuggestions(items);
      setActiveIdx(-1);
      setOpen(items.length > 0);
    }, 120);
  }, []);

  useEffect(() => () => {
    clearTimeout(timerRef.current);
    clearTimeout(blurTimerRef.current);
  }, []);

  const submitTerm = (term) => {
    const clean = String(term || '').trim();
    if (!clean) return;
    clearTimeout(timerRef.current);
    clearTimeout(blurTimerRef.current);
    setQuery(clean);
    setOpen(false);
    setSuggestions([]);
    setActiveIdx(-1);
    onSelectTerm(clean);
  };

  const handleKeyDown = (e) => {
    if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown') {
      if (!open || !suggestions.length) return;
      e.preventDefault();
      setActiveIdx((prev) => (prev >= suggestions.length - 1 ? 0 : prev + 1));
    } else if (e.key === 'ArrowUp') {
      if (!open || !suggestions.length) return;
      e.preventDefault();
      setActiveIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && activeIdx >= 0 && suggestions[activeIdx]) {
        submitTerm(suggestions[activeIdx].term);
      } else {
        submitTerm(query);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const isListExpanded = Boolean(open && suggestions.length > 0);
  const activeOptionId = isListExpanded && activeIdx >= 0 ? `${listboxId}-opt-${activeIdx}` : undefined;

  return (
    <div className="dict-search-wrap">
      <div className="dict-search-input-row">
        <Search size={18} className="dict-search-icon" aria-hidden="true" />
        <input
          type="text"
          className="dict-search-input"
          value={query}
          placeholder={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isListExpanded}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-label="Tìm kiếm từ điển"
          autoComplete="off"
          spellCheck="false"
          onChange={(e) => {
            setQuery(e.target.value);
            fetchSuggestions(e.target.value);
          }}
          onFocus={() => {
            clearTimeout(blurTimerRef.current);
            if (suggestions.length > 0) setOpen(true);
          }}
          onBlur={() => {
            clearTimeout(blurTimerRef.current);
            blurTimerRef.current = setTimeout(() => setOpen(false), 160);
          }}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            className="dict-clear-btn"
            aria-label="Xóa từ khóa"
            onClick={() => {
              setQuery('');
              setSuggestions([]);
              setOpen(false);
              setActiveIdx(-1);
            }}
          >
            <X size={16} />
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary btn-sm dict-submit-btn"
          onClick={() => submitTerm(query)}
        >
          Tra từ
        </button>
      </div>

      {isListExpanded && (
        <div id={listboxId} className="dict-suggest-list" role="listbox">
          {suggestions.map((item, idx) => (
            <button
              key={`${item.lemma_id || item.term}-${idx}`}
              id={`${listboxId}-opt-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              className={`dict-suggest-row ${idx === activeIdx ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => submitTerm(item.term)}
              onMouseEnter={() => setActiveIdx(idx)}
            >
              <span className="dict-suggest-main">
                <strong className="dict-suggest-term">{item.term}</strong>
                {item.pos && <span className="dict-suggest-pos">{item.pos}</span>}
                {item.cefr && <span className="dict-suggest-cefr">{item.cefr}</span>}
              </span>
              <span className="dict-suggest-meaning">{item.meaning}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DictionaryCard({
  result,
  loading,
  error,
  onPickRelated,
  sets = [],
  onSaveWordToSet,
  compact = false,
}) {
  const [selectedSetId, setSelectedSetId] = useState(sets[0]?.id || '');
  const [savedKeys, setSavedKeys] = useState(() => new Set());
  const setSelectId = useId();

  useEffect(() => {
    if (!sets.length) return;
    if (!selectedSetId || !sets.some((s) => String(s.id) === String(selectedSetId))) {
      setSelectedSetId(sets[0].id);
    }
  }, [sets, selectedSetId]);

  if (loading) {
    return (
      <div className="dict-card dict-card-loading" aria-busy="true">
        <div className="dict-skel dict-skel-title" />
        <div className="dict-skel dict-skel-line" />
        <div className="dict-skel dict-skel-line short" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="dict-card dict-card-empty">
        <AlertCircle size={20} />
        <p>{error}</p>
      </div>
    );
  }

  if (!result) return null;

  if (!result.found || !result.entries?.length) {
    return (
      <div className="dict-card dict-card-empty">
        <p>Không tìm thấy định nghĩa cho <strong>“{result.term}”</strong>.</p>
      </div>
    );
  }

  const primary = result.entries[0];
  const badge = SOURCE_BADGES[result.source_kind] || SOURCE_BADGES.base;
  const variantHint = isUsUkVariant(result.term, primary.word)
    ? `“${result.term}” là biến thể chính tả Anh–Mỹ của “${primary.word}”.`
    : '';
  const inflectedIpa =
    result.term && primary.word && result.term.toLowerCase() !== primary.word.toLowerCase()
      ? synthesizeInflectionIpa(primary.word, result.term, primary.ipa)
      : null;
  const dualIpa = extractDualIpa(primary, result.term);

  const getSenseSaveKey = (entry, idx, targetId) =>
    `${entry.lemma_id || `${entry.word}:${entry.pos || idx}`}:${targetId}`;

  const handleSave = (entry, idx) => {
    if (!onSaveWordToSet) return;
    const targetId = selectedSetId || sets[0]?.id;
    if (!targetId) {
      toast('Bạn chưa có bộ từ cá nhân nào để lưu. Hãy tạo một bộ từ trước nhé.', { type: 'info' });
      return;
    }
    const didSave = onSaveWordToSet(targetId, entry);
    if (didSave) {
      const key = getSenseSaveKey(entry, idx, targetId);
      setSavedKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
    }
  };

  return (
    <article className={`dict-card ${compact ? 'is-compact' : ''}`}>
      <header className="dict-card-header">
        <div className="dict-headword-row">
          <h2 className="dict-headword">{primary.word}</h2>
          {primary.syllables && primary.syllables.includes('·') && (
            <span className="dict-syllable-chip" title="Tách âm tiết">
              {primary.syllables}
              {primary.syllable_count > 1 ? ` · ${primary.syllable_count} âm tiết` : ''}
            </span>
          )}
          {primary.cefr && <span className="dict-cefr-pill">{primary.cefr}</span>}
          {primary.register && primary.register !== 'neutral' && (
            <span className="dict-register-pill">
              {formatRegisterLabel(primary.register)}
            </span>
          )}
          <span className={`dict-source-badge ${badge.cls}`} title={badge.title}>
            {badge.label}
          </span>
          <a
            className="dict-cambridge-link"
            href={`https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(String(primary.word || '').trim().toLowerCase())}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Đối chiếu trên Cambridge Dictionary"
          >
            Cambridge ↗
          </a>
        </div>

        {variantHint && <p className="dict-hint-line">{variantHint}</p>}
        {inflectedIpa && (
          <p className="dict-hint-line">
            Biến hình <strong>{result.term}</strong>: <span className="dict-ipa-inline">{inflectedIpa}</span>
          </p>
        )}
        {isHeteronym(primary.word) && new Set(result.entries.map((e) => e.pos).filter(Boolean)).size > 1 && (
          <p className="dict-hint-line">
            Từ đồng tự dị âm: mỗi từ loại bên dưới có phiên âm và giọng đọc riêng.
          </p>
        )}

        <div className="dict-ipa-bar">
          <div className="dict-ipa-item">
            <span className="dict-accent-tag">🇬🇧 UK</span>
            <span className="dict-ipa-text">{dualIpa.uk || '—'}</span>
            <button
              type="button"
              className="dict-speak-btn"
              aria-label={`Nghe giọng Anh-Anh của ${primary.word}`}
              onClick={() => playDictionaryAudio(primary.word, { accent: 'uk', lemmaId: primary.lemma_id, pos: primary.pos, ipa: dualIpa.uk })}
            >
              <Volume2 size={16} />
            </button>
          </div>
          <div className="dict-ipa-item">
            <span className="dict-accent-tag">🇺🇸 US</span>
            <span className="dict-ipa-text">{dualIpa.us || '—'}</span>
            <button
              type="button"
              className="dict-speak-btn"
              aria-label={`Nghe giọng Anh-Mỹ của ${primary.word}`}
              onClick={() => playDictionaryAudio(primary.word, { accent: 'us', lemmaId: primary.lemma_id, pos: primary.pos, ipa: dualIpa.us })}
            >
              <Volume2 size={16} />
            </button>
          </div>
        </div>
        {dualIpa.contrastNoteVi && (
          <p className="dict-hint-line dict-ipa-contrast">{dualIpa.contrastNoteVi}</p>
        )}
        {onSaveWordToSet && sets.length > 1 && (
          <div className="dict-save-target-bar">
            <label htmlFor={setSelectId} className="dict-save-target-label">
              Lưu từ vào bộ:
            </label>
            <select
              id={setSelectId}
              className="dict-set-select"
              value={selectedSetId}
              onChange={(e) => setSelectedSetId(e.target.value)}
            >
              {sets.map((s) => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </select>
          </div>
        )}
      </header>

      <div className="dict-senses-list">
        {result.entries.map((entry, idx) => {
          const targetId = selectedSetId || sets[0]?.id || '';
          const isSaved = savedKeys.has(getSenseSaveKey(entry, idx, targetId));
          return (
            <section key={entry.lemma_id || `${entry.word}-${idx}`} className="dict-sense-block">
              <div className="dict-sense-top">
                <span className="dict-pos-pill">{POS_LABELS[entry.pos] || entry.pos || 'Từ vựng'}</span>
                {idx > 0 && entry.ipa && (
                  <button
                    type="button"
                    className="dict-sense-speak-mini"
                    onClick={() => playDictionaryAudio(entry.word, { accent: 'uk', lemmaId: entry.lemma_id, pos: entry.pos, ipa: entry.ipa })}
                  >
                    <Volume2 size={14} /> {entry.ipa}
                  </button>
                )}
                {onSaveWordToSet && sets.length > 0 && (
                  <div className="dict-save-inline">
                    <button
                      type="button"
                      className={`btn btn-sm ${isSaved ? 'btn-secondary' : 'btn-ghost'} dict-save-btn`}
                      onClick={() => handleSave(entry, idx)}
                    >
                      {isSaved ? <Check size={14} /> : <BookmarkPlus size={14} />}
                      <span>{isSaved ? 'Đã lưu' : 'Lưu vào bộ từ'}</span>
                    </button>
                  </div>
                )}
              </div>

              {(() => {
                const shortVi = String(entry.short_meaning_vi || '').trim();
                const fullVi = String(entry.meaning_vi || '').trim();
                const normShort = shortVi.toLowerCase().replace(/[.,;:!?]+$/g, '').trim();
                const normFull = fullVi.toLowerCase().replace(/[.,;:!?]+$/g, '').trim();
                const showDetailVi = Boolean(fullVi && (!shortVi || normFull !== normShort));
                return (
                  <>
                    {shortVi && <p className="dict-meaning-short-vi">{shortVi}</p>}
                    {showDetailVi && (
                      <p className={`dict-meaning-vi ${shortVi ? 'is-secondary' : ''}`}>{fullVi}</p>
                    )}
                  </>
                );
              })()}
              {entry.meaning_en && <p className="dict-meaning-en">{entry.meaning_en}</p>}

              {entry.example_en && (
                <div className="dict-example-box">
                  <div className="dict-example-en-row">
                    <span>{entry.example_en}</span>
                    <button
                      type="button"
                      className="dict-speak-btn small"
                      aria-label="Nghe câu ví dụ"
                      onClick={() => playDictionaryAudio(entry.example_en, { accent: 'us' })}
                    >
                      <Volume2 size={14} />
                    </button>
                  </div>
                  {entry.example_vi && <p className="dict-example-vi">{entry.example_vi}</p>}
                </div>
              )}

              {entry.collocations?.length > 0 && (
                <div className="dict-meta-group">
                  <h3 className="dict-meta-heading">Cụm từ kết hợp</h3>
                  <div className="dict-chip-list">
                    {entry.collocations.map((c) => (
                      <span key={c} className="dict-chip">{c}</span>
                    ))}
                  </div>
                </div>
              )}

              {(() => {
                const family = extractWordFamily(entry);
                if (!family.total) return null;
                return (
                  <div className="dict-meta-group">
                    <h3 className="dict-meta-heading">Họ từ (Word Family)</h3>
                    <div className="dict-family-groups">
                      {WORD_FAMILY_GROUPS.map(({ key, badge: posBadge }) => {
                        const words = family[key];
                        if (!words || !words.length) return null;
                        return (
                          <div key={key} className="dict-family-row">
                            <span className="dict-family-pos">{posBadge}</span>
                            <div className="dict-chip-list">
                              {words.map((w) => (
                                <button
                                  key={`${key}-${w}`}
                                  type="button"
                                  className="dict-chip is-clickable"
                                  onClick={() => onPickRelated(cleanRelatedTerm(w))}
                                >
                                  {w}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {(entry.synonyms?.length > 0 || entry.antonyms?.length > 0) && (
                <div className="dict-meta-group">
                  <h3 className="dict-meta-heading">Đồng nghĩa &amp; Trái nghĩa</h3>
                  <div className="dict-chip-list">
                    {(entry.synonyms || []).map((s) => (
                      <button
                        key={`syn-${s}`}
                        type="button"
                        className="dict-chip is-syn is-clickable"
                        onClick={() => onPickRelated(s)}
                      >
                        = {s}
                      </button>
                    ))}
                    {(entry.antonyms || []).map((a) => (
                      <button
                        key={`ant-${a}`}
                        type="button"
                        className="dict-chip is-ant is-clickable"
                        onClick={() => onPickRelated(a)}
                      >
                        ≠ {a}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {entry.confusables?.length > 0 && (
                <div className="dict-meta-group">
                  <h3 className="dict-meta-heading">Từ dễ nhầm lẫn</h3>
                  <ul className="dict-confusable-list">
                    {entry.confusables.map((cf, i) => (
                      <li key={`${cf.word}-${i}`}>
                        <button
                          type="button"
                          className="dict-confusable-link"
                          onClick={() => onPickRelated(cleanRelatedTerm(cf.word))}
                        >
                          {cf.word}
                        </button>
                        <span>: {cf.note_vi}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </article>
  );
}

export default function DictionaryView({
  sets = [],
  onUpdateSet,
  onAddCardToSet,
  currentUser,
  onOpenAuth,
  initialTerm = '',
  jumpSeq = 0,
}) {
  const [subView, setSubView] = useState('lookup');
  const [termA, setTermA] = useState('');
  const [resA, setResA] = useState(null);
  const [loadingA, setLoadingA] = useState(false);
  const [errA, setErrA] = useState('');

  const [compareMode, setCompareMode] = useState(false);
  const [termB, setTermB] = useState('');
  const [resB, setResB] = useState(null);
  const [loadingB, setLoadingB] = useState(false);
  const [errB, setErrB] = useState('');

  const [randomCefr, setRandomCefr] = useState('');
  const seqARef = useRef(0);
  const seqBRef = useRef(0);
  const mountedDeepLinkRef = useRef(false);

  const runLookupA = useCallback(async (word, { syncUrl = true } = {}) => {
    const clean = String(word || '').trim();
    if (!clean) return;
    const seq = ++seqARef.current;
    setTermA(clean);
    setLoadingA(true);
    setErrA('');
    if (syncUrl) {
      syncDictionaryUrl(clean);
    }
    try {
      const data = await lookupDictionaryWord(clean);
      if (seq !== seqARef.current) return;
      setResA(data);
    } catch {
      if (seq !== seqARef.current) return;
      setErrA('Không tải được dữ liệu từ điển. Vui lòng thử lại.');
    } finally {
      if (seq === seqARef.current) setLoadingA(false);
    }
  }, []);

  // Parse `/tu-dien/<slug>` and `?q=` deep-link on mount & external jump (e.g. Command Palette)
  useEffect(() => {
    if (initialTerm && jumpSeq > 0) {
      setSubView('lookup');
      runLookupA(initialTerm, { syncUrl: true });
      mountedDeepLinkRef.current = true;
      return;
    }
    if (mountedDeepLinkRef.current) return;
    mountedDeepLinkRef.current = true;

    const fromProp = String(initialTerm || '').trim();
    const fromLocation =
      typeof window !== 'undefined' && window.location
        ? parseDictionaryDeepLink(window.location.pathname, window.location.search)
        : '';
    const target = fromProp || fromLocation;
    if (target) {
      setSubView('lookup');
      runLookupA(target, { syncUrl: false });
    }
  }, [initialTerm, jumpSeq, runLookupA]);

  const runLookupB = useCallback(async (word) => {
    const seq = ++seqBRef.current;
    setTermB(word);
    setLoadingB(true);
    setErrB('');
    try {
      const data = await lookupDictionaryWord(word);
      if (seq !== seqBRef.current) return;
      setResB(data);
    } catch {
      if (seq !== seqBRef.current) return;
      setErrB('Không tải được dữ liệu từ điển. Vui lòng thử lại.');
    } finally {
      if (seq === seqBRef.current) setLoadingB(false);
    }
  }, []);

  const handleRandom = async () => {
    setLoadingA(true);
    setErrA('');
    try {
      const items = await fetchRandomDictionaryWords(randomCefr, 1);
      if (items.length > 0) {
        const w = items[0].word;
        await runLookupA(w);
      } else {
        setLoadingA(false);
      }
    } catch {
      setLoadingA(false);
      setErrA('Không lấy được từ ngẫu nhiên lúc này.');
    }
  };

  const handleSaveWordToSet = (setId, entry) => {
    if (onAddCardToSet) {
      return onAddCardToSet(setId, entry);
    }
    if (!currentUser) {
      if (onOpenAuth) onOpenAuth('/home?tab=dictionary');
      return false;
    }
    const targetSet = sets.find((s) => s.id === setId);
    if (!targetSet || !onUpdateSet) {
      toast('Bạn chưa có bộ từ cá nhân nào để lưu. Hãy tạo một bộ từ trước nhé.', { type: 'info' });
      return false;
    }
    const cleanWord = String(entry.word || '').trim();
    const normWord = cleanWord.toLowerCase();
    const normEntryPos = String(entry.pos || '').trim().toLowerCase();
    const legacyTerm = normEntryPos ? `${normWord} (${normEntryPos})` : normWord;
    const exists = (targetSet.cards || []).some((c) => {
      const normCard = (c.term || '').trim().toLowerCase();
      const normCardPos = String(c.pos || '').trim().toLowerCase();
      if (normCard === legacyTerm) return true;
      if (normCard !== normWord) return false;
      // Same clean headword: only duplicate when POS matches (or either side has no POS)
      return !normEntryPos || !normCardPos || normCardPos === normEntryPos;
    });
    if (exists) {
      toast(`“${cleanWord}” đã có sẵn trong bộ “${targetSet.title}”.`, { type: 'info' });
      return false;
    }
    const newCard = {
      id: `dict-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      term: cleanWord,
      definition: entry.meaning_vi || entry.short_meaning_vi || entry.meaning_en || '',
      shortMeaningVi: entry.short_meaning_vi || '',
      meaningVi: entry.meaning_vi || '',
      meaningEn: entry.meaning_en || '',
      collocations: Array.isArray(entry.collocations) ? entry.collocations.slice(0, 4) : [],
      ipa: entry.ipa || entry.ipa_us || '',
      pos: entry.pos || '',
      example: entry.example_en || '',
      example_vi: entry.example_vi || '',
    };
    onUpdateSet({
      ...targetSet,
      cards: [...(targetSet.cards || []), newCard],
    });
    toast(`Đã lưu “${cleanWord}” vào bộ “${targetSet.title}”.`, { type: 'success' });
    return true;
  };

  const handleSaveChunkBatch = (setId, entries, topicLabel) => {
    if (!currentUser) {
      if (onOpenAuth) onOpenAuth('/home?tab=dictionary');
      return 0;
    }
    if (onAddCardToSet) {
      let added = 0;
      for (const entry of entries) {
        if (onAddCardToSet(setId, entry)) added += 1;
      }
      return added;
    }
    const targetSet = sets.find((s) => s.id === setId);
    if (!targetSet || !onUpdateSet) {
      toast('Bạn chưa có bộ từ cá nhân nào để lưu. Hãy tạo một bộ từ trước nhé.', { type: 'info' });
      return 0;
    }
    const existingKeys = new Set();
    for (const c of targetSet.cards || []) {
      const nt = (c.term || '').trim().toLowerCase();
      const np = String(c.pos || '').trim().toLowerCase();
      if (nt) existingKeys.add(`${nt}||${np}`);
    }
    const newCards = [];
    for (const entry of entries) {
      const cleanWord = String(entry.word || '').trim();
      const normWord = cleanWord.toLowerCase();
      const normPos = String(entry.pos || '').trim().toLowerCase();
      const legacyTerm = normPos ? `${normWord} (${normPos})` : normWord;
      const isDup =
        existingKeys.has(`${normWord}||${normPos}`) ||
        existingKeys.has(`${legacyTerm}||${normPos}`) ||
        existingKeys.has(`${legacyTerm}||`) ||
        (!normPos && [...existingKeys].some((k) => k.startsWith(`${normWord}||`)));
      if (isDup) continue;
      existingKeys.add(`${normWord}||${normPos}`);
      newCards.push({
        id: `dict-${Date.now()}-${newCards.length}-${Math.random().toString(36).slice(2, 6)}`,
        term: cleanWord,
        definition: entry.meaning_vi || entry.short_meaning_vi || entry.meaning_en || '',
        shortMeaningVi: entry.short_meaning_vi || '',
        meaningVi: entry.meaning_vi || '',
        meaningEn: entry.meaning_en || '',
        collocations: Array.isArray(entry.collocations) ? entry.collocations.slice(0, 4) : [],
        ipa: entry.ipa || entry.ipa_us || '',
        pos: entry.pos || '',
        example: entry.example_en || '',
        example_vi: entry.example_vi || '',
      });
    }
    if (!newCards.length) {
      toast(`Tất cả cụm từ trong “${topicLabel}” đã có trong bộ “${targetSet.title}”.`, { type: 'info' });
      return 0;
    }
    onUpdateSet({
      ...targetSet,
      cards: [...(targetSet.cards || []), ...newCards],
    });
    toast(`Đã lưu ${newCards.length} cụm từ “${topicLabel}” vào bộ “${targetSet.title}”.`, { type: 'success' });
    return newCards.length;
  };

  const handleJumpLookup = (word) => {
    setSubView('lookup');
    runLookupA(word, { syncUrl: true });
  };

  const hasResult = Boolean(resA || loadingA || errA);

  return (
    <div className={`dict-workspace ${hasResult ? 'has-result' : ''}`} data-testid="dictionary-workspace">
      <div className="dict-subtabs" role="tablist" aria-label="Chế độ Từ điển và Phát âm">
        {DICT_SUBTABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={subView === tab.id}
            className={`dict-subtab-btn ${subView === tab.id ? 'is-active' : ''}`}
            onClick={() => setSubView(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subView !== 'lookup' ? (
        <PronunciationLabView
          mode={subView}
          sets={sets}
          onLookupWord={handleJumpLookup}
          onAddCardToSet={handleSaveWordToSet}
          onSaveChunkBatch={handleSaveChunkBatch}
        />
      ) : (
        <>
          <div className={`dict-hero ${hasResult ? 'has-result' : ''}`}>
            <div className="dict-hero-head">
              <div className="dict-hero-copy">
                <h1 className="dict-title">Từ điển QuizFast</h1>
                <p className="dict-subtitle">
                  Tra nghĩa, phiên âm Anh–Anh / Anh–Mỹ, cụm từ kết hợp, họ từ &amp; lưu thẳng vào bộ thẻ học.
                </p>
              </div>
              <div className="dict-hero-tools">
                <select
                  className="dict-cefr-select"
                  aria-label="Chọn cấp độ CEFR cho từ ngẫu nhiên"
                  value={randomCefr}
                  onChange={(e) => setRandomCefr(e.target.value)}
                >
                  <option value="">Mọi cấp độ</option>
                  <option value="A1">A1</option>
                  <option value="A2">A2</option>
                  <option value="B1">B1</option>
                  <option value="B2">B2</option>
                  <option value="C1">C1</option>
                </select>
                <button type="button" className="btn btn-secondary btn-sm dict-tool-btn" onClick={handleRandom}>
                  <Shuffle size={15} />
                  <span>Từ ngẫu nhiên</span>
                </button>
                <button
                  type="button"
                  className={`btn btn-sm dict-tool-btn ${compareMode ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setCompareMode((v) => !v)}
                >
                  <GitCompareArrows size={15} />
                  <span>{compareMode ? 'Đóng so sánh' : 'So sánh 2 từ'}</span>
                </button>
              </div>
            </div>

            <DictionarySearchBox initialValue={termA} onSelectTerm={runLookupA} />
          </div>

          {!resA && !loadingA && !errA && !compareMode && (
            <div className="dict-welcome">
              <p className="dict-welcome-title">Thử tra nhanh một vài từ hay gặp:</p>
              <div className="dict-quick-chips">
                {['record', 'acquire', 'present', 'close', 'impact', 'sustainable'].map((w) => (
                  <button key={w} type="button" className="dict-chip is-clickable" onClick={() => runLookupA(w)}>
                    {w}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className={`dict-panes ${compareMode ? 'is-compare' : ''}`}>
            <div className="dict-pane">
              <DictionaryCard
                result={resA}
                loading={loadingA}
                error={errA}
                onPickRelated={runLookupA}
                sets={sets}
                onSaveWordToSet={handleSaveWordToSet}
                compact={compareMode}
              />
            </div>

            {compareMode && (
              <div className="dict-pane dict-pane-b">
                <DictionarySearchBox
                  initialValue={termB}
                  placeholder="Nhập từ thứ hai để so sánh..."
                  onSelectTerm={runLookupB}
                />
                <DictionaryCard
                  result={resB}
                  loading={loadingB}
                  error={errB}
                  onPickRelated={runLookupB}
                  sets={sets}
                  onSaveWordToSet={handleSaveWordToSet}
                  compact
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
