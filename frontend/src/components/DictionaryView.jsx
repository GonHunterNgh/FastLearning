import React, { useState, useEffect, useRef, useCallback, useId, useMemo } from 'react';
import {
  Search,
  Volume2,
  GitCompareArrows,
  Shuffle,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Check,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import {
  lookupDictionaryWord,
  suggestDictionaryWords,
  fetchRandomDictionaryWords,
  playDictionaryAudio,
  isDuplicateDictionaryCard,
  normalizePosTag,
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
  { key: 'noun', pos: 'n', label: 'Danh từ' },
  { key: 'verb', pos: 'v', label: 'Động từ' },
  { key: 'adj', pos: 'adj', label: 'Tính từ' },
  { key: 'adv', pos: 'adv', label: 'Trạng từ' },
  { key: 'other', pos: 'other', label: 'Khác' },
];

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

const POS_TONE_CLASS = {
  n: 'is-pos-n',
  v: 'is-pos-v',
  adj: 'is-pos-adj',
  adv: 'is-pos-adv',
};

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedExample(sentence, headword) {
  const text = String(sentence || '');
  const cleanWord = String(headword || '').trim();
  if (!text || !cleanWord || cleanWord.length < 2) return text;
  const stem = cleanWord.length > 4 && cleanWord.endsWith('e') ? cleanWord.slice(0, -1) : cleanWord;
  const pattern = cleanWord.includes(' ')
    ? `\\b${escapeRegExp(cleanWord)}\\b`
    : `\\b(?:${escapeRegExp(cleanWord)}|${escapeRegExp(stem)}(?:s|es|ed|ing|er|est|ies|ied)?)\\b`;
  const re = new RegExp(`(${pattern})`, 'gi');
  const parts = text.split(re);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? <strong key={i} className="dict-ex-highlight">{part}</strong> : part
  );
}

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
  const [expandedGroups, setExpandedGroups] = useState(() => new Set([0]));
  const [bookmarkOpen, setBookmarkOpen] = useState(false);
  const bookmarkRef = useRef(null);
  const setSelectId = useId();

  useEffect(() => {
    if (!sets.length) return;
    if (!selectedSetId || !sets.some((s) => String(s.id) === String(selectedSetId))) {
      setSelectedSetId(sets[0].id);
    }
  }, [sets, selectedSetId]);

  useEffect(() => {
    setExpandedGroups(new Set([0]));
    setBookmarkOpen(false);
  }, [result?.matched_word, result?.term]);

  useEffect(() => {
    if (!bookmarkOpen) return;
    const handleOutside = (e) => {
      if (bookmarkRef.current && !bookmarkRef.current.contains(e.target)) {
        setBookmarkOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setBookmarkOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [bookmarkOpen]);

  const primary = result?.entries?.[0] || null;
  const richEntry = result?.rich_entry || null;

  const posGroups = useMemo(() => {
    if (!result?.entries?.length) return [];

    const toFallbackGroup = (entry) => {
      const shortVi = String(entry.short_meaning_vi || '').trim();
      const fullVi = String(entry.meaning_vi || '').trim();
      const normShort = shortVi.toLowerCase().replace(/[.,;:!?]+$/g, '').trim();
      const normFull = fullVi.toLowerCase().replace(/[.,;:!?]+$/g, '').trim();
      const detailVi = fullVi && (!shortVi || normFull !== normShort) ? fullVi : '';
      const synItems = (entry.synonyms || []).map((s) =>
        typeof s === 'string' ? { word: s, gloss_vi: '' } : s
      );
      return {
        word: entry.word || primary?.word || '',
        pos: entry.pos || '',
        matchedEntry: entry,
        senses: [
          {
            meaning_vi: shortVi || fullVi || entry.meaning_en || '',
            detail_vi: detailVi,
            gloss_en: entry.meaning_en || '',
            example_en: entry.example_en || '',
            example_vi: entry.example_vi || '',
            synonyms: synItems,
          },
        ],
      };
    };

    if (richEntry?.parts_of_speech?.length > 0) {
      const richWord = String(richEntry.word || primary?.word || '').trim();
      const richWordLower = richWord.toLowerCase();
      const entryByPos = new Map();
      const sameWordEntries = [];
      const otherWordEntries = [];
      for (const e of result.entries) {
        const ew = String(e.word || '').trim().toLowerCase();
        const ep = normalizePosTag(e.pos);
        if (ew === richWordLower) {
          sameWordEntries.push(e);
          if (ep && !entryByPos.has(ep)) entryByPos.set(ep, e);
        } else {
          otherWordEntries.push(e);
        }
      }

      const richGroups = richEntry.parts_of_speech.map((grp) => {
        const posKey = normalizePosTag(grp.pos);
        return {
          word: richWord,
          pos: posKey || grp.pos || '',
          matchedEntry: posKey ? entryByPos.get(posKey) || null : null,
          senses: Array.isArray(grp.senses) ? grp.senses : [],
        };
      });
      const coveredPos = new Set(richGroups.map((g) => normalizePosTag(g.pos)).filter(Boolean));
      const missingSameWordEntries = sameWordEntries.filter((e) => {
        const ep = normalizePosTag(e.pos);
        return !ep || !coveredPos.has(ep);
      });
      return [
        ...richGroups,
        ...missingSameWordEntries.map(toFallbackGroup),
        ...otherWordEntries.map(toFallbackGroup),
      ];
    }

    return result.entries.map(toFallbackGroup);
  }, [result, richEntry, primary]);

  const wordFamilySections = useMemo(() => {
    if (!primary) return [];
    if (Array.isArray(richEntry?.word_family) && richEntry.word_family.length > 0) {
      const buckets = new Map();
      for (const item of richEntry.word_family) {
        const p = String(item.pos || 'n').toLowerCase();
        const label = POS_LABELS[p] || 'Khác';
        if (!buckets.has(label)) buckets.set(label, []);
        buckets.get(label).push({
          word: item.word,
          gloss_vi: item.gloss_vi || '',
        });
      }
      return Array.from(buckets.entries()).map(([label, items]) => ({ label, items }));
    }

    const family = extractWordFamily(primary);
    if (!family.total) return [];
    return WORD_FAMILY_GROUPS.map(({ key, label }) => {
      const words = family[key];
      if (!words || !words.length) return null;
      return {
        label,
        items: words.map((w) => ({ word: cleanRelatedTerm(w), gloss_vi: '' })),
      };
    }).filter(Boolean);
  }, [primary, richEntry]);

  const collocationItems = useMemo(() => {
    if (!primary) return [];
    if (Array.isArray(richEntry?.collocations) && richEntry.collocations.length > 0) {
      return richEntry.collocations
        .filter((c) => c && c.phrase)
        .map((c) => ({ phrase: c.phrase, meaning_vi: c.meaning_vi || '' }));
    }
    const raw = Array.isArray(primary.collocations) ? primary.collocations : [];
    return raw
      .filter((c) => typeof c === 'string' && c.trim())
      .map((c) => ({ phrase: c.trim(), meaning_vi: '' }));
  }, [primary, richEntry]);

  if (loading) {
    return (
      <div className="dict-card dict-card-loading" role="status" aria-busy="true" aria-live="polite">
        <div className="dict-loading-status" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, color: 'var(--text-secondary)', fontSize: 13.5, fontWeight: 600 }}>
          <Loader2 size={16} className="spin-icon" aria-hidden="true" />
          <span>Đang tra từ...</span>
        </div>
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

  const isEchoOnlyFallback = Boolean(
    primary &&
    result.entries?.length === 1 &&
    primary.source_kind === 'fallback' &&
    !String(primary.meaning_en || '').trim() &&
    String(primary.meaning_vi || '').trim().toLowerCase() === String(primary.word || result.term || '').trim().toLowerCase()
  );

  if (!result.found || !result.entries?.length || !primary || isEchoOnlyFallback) {
    return (
      <div className="dict-card dict-card-empty">
        <p>Không tìm thấy định nghĩa cho <strong>“{result.term}”</strong>.</p>
      </div>
    );
  }

  const variantHint = isUsUkVariant(result.term, primary.word)
    ? `“${result.term}” là biến thể chính tả Anh–Mỹ của “${primary.word}”.`
    : '';
  const inflectedIpa =
    result.term && primary.word && result.term.toLowerCase() !== primary.word.toLowerCase()
      ? synthesizeInflectionIpa(primary.word, result.term, primary.ipa)
      : null;
  const dualIpa = extractDualIpa(primary, result.term);

  const primaryMeaningVi =
    String(richEntry?.primary_meaning_vi || '').trim() ||
    String(primary.short_meaning_vi || '').split(',')[0].trim() ||
    String(primary.meaning_vi || '').trim();
  const overviewVi = String(richEntry?.overview_vi || '').trim();
  const hasSidebar = !compact && (wordFamilySections.length > 0 || collocationItems.length > 0);
  const targetSetId = selectedSetId || sets[0]?.id || '';

  const getSenseSaveKey = (entry, idx, targetId) =>
    `${entry.lemma_id ? `${entry.lemma_id}:${entry.pos || ''}` : `${entry.word}:${entry.pos || idx}`}:${targetId}`;

  const buildSaveEntryForGroup = (group) => {
    const firstSense = group.senses[0] || {};
    const matched = group.matchedEntry || null;
    const groupWord = group.word || matched?.word || primary.word;
    const sameWordAsPrimary = groupWord.toLowerCase() === String(primary.word || '').toLowerCase();
    const allowPrimaryIpa = sameWordAsPrimary && !isHeteronym(groupWord);
    return {
      ...(matched || {}),
      lemma_id: matched?.lemma_id || null,
      word: groupWord,
      pos: group.pos || matched?.pos || '',
      short_meaning_vi: firstSense.meaning_vi || matched?.short_meaning_vi || '',
      meaning_vi: firstSense.detail_vi || firstSense.meaning_vi || matched?.meaning_vi || '',
      meaning_en: firstSense.gloss_en || matched?.meaning_en || '',
      example_en: firstSense.example_en || matched?.example_en || '',
      example_vi: firstSense.example_vi || matched?.example_vi || '',
      collocations: sameWordAsPrimary
        ? collocationItems.map((c) => c.phrase).slice(0, 4)
        : (Array.isArray(matched?.collocations) ? matched.collocations.slice(0, 4) : []),
      ipa: matched?.ipa || (allowPrimaryIpa ? (primary.ipa || '') : ''),
      ipa_us: matched?.ipa_us || (allowPrimaryIpa ? (primary.ipa_us || '') : ''),
    };
  };

  const handleSaveGroup = (group, idx) => {
    if (!onSaveWordToSet) return;
    if (!targetSetId) {
      toast('Bạn chưa có bộ từ cá nhân nào để lưu. Hãy tạo một bộ từ trước nhé.', { type: 'info' });
      return;
    }
    const saveEntry = buildSaveEntryForGroup(group);
    const didSave = onSaveWordToSet(targetSetId, saveEntry);
    if (didSave) {
      const key = getSenseSaveKey(saveEntry, idx, targetSetId);
      setSavedKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
    }
  };

  const anyGroupSaved = posGroups.some((grp, idx) =>
    savedKeys.has(getSenseSaveKey(buildSaveEntryForGroup(grp), idx, targetSetId))
  );

  const toggleGroup = (idx) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const openGroup = (idx) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      next.add(idx);
      return next;
    });
  };

  const renderSidebarBlocks = () => (
    <>
      {wordFamilySections.length > 0 && (
        <section className={compact ? 'dict-meta-group' : 'dict-card dict-side-card'}>
          <h3 className="dict-meta-heading">
            <span className="dict-side-dot" aria-hidden="true" />
            <span>Họ từ</span>
          </h3>
          <div className="dict-wf-sections">
            {wordFamilySections.map((sec) => (
              <div key={sec.label} className="dict-wf-group">
                <span className="dict-wf-pos-label">{sec.label}</span>
                <div className="dict-wf-list">
                  {sec.items.map((item) => (
                    <button
                      key={`${sec.label}-${item.word}`}
                      type="button"
                      className="dict-wf-row"
                      onClick={() => onPickRelated(cleanRelatedTerm(item.word))}
                    >
                      <span className="dict-wf-word">{item.word}</span>
                      {item.gloss_vi && <span className="dict-wf-gloss">{item.gloss_vi}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {collocationItems.length > 0 && (
        <section className={compact ? 'dict-meta-group' : 'dict-card dict-side-card'}>
          <h3 className="dict-meta-heading">
            <span className="dict-side-dot" aria-hidden="true" />
            <span>Cụm từ kết hợp</span>
          </h3>
          <div className="dict-colloc-list">
            {collocationItems.map((item) => (
              <button
                key={item.phrase}
                type="button"
                className="dict-colloc-item"
                onClick={() => onPickRelated(item.phrase)}
              >
                <span className="dict-colloc-copy">
                  <span className="dict-colloc-phrase">{item.phrase}</span>
                  {item.meaning_vi && <span className="dict-colloc-vi">{item.meaning_vi}</span>}
                </span>
                <ChevronRight size={15} className="dict-colloc-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );

  return (
    <div className={`dict-entry-grid ${hasSidebar ? 'has-sidebar' : ''} ${compact ? 'is-compact' : ''}`}>
      <article className={`dict-card dict-main-card ${compact ? 'is-compact' : ''}`}>
        <header className="dict-card-header">
          <div className="dict-headword-row">
            <div className="dict-headword-main">
              <h2 className="dict-headword">{primary.word}</h2>
              {primary.syllables && primary.syllables.includes('·') && (
                <span className="dict-syllable-chip" title="Tách âm tiết">
                  {primary.syllables}
                  {primary.syllable_count > 1 ? ` · ${primary.syllable_count} âm tiết` : ''}
                </span>
              )}
              {primary.cefr && <span className="dict-cefr-pill">{primary.cefr}</span>}
              {posGroups.map((grp, idx) => {
                const isOtherWord = grp.word && grp.word.toLowerCase() !== String(primary.word || '').toLowerCase();
                if (isOtherWord) return null;
                return (
                  <button
                    key={`head-pos-${grp.word}-${grp.pos || idx}-${idx}`}
                    type="button"
                    className={`dict-pos-pill is-head-pill ${POS_TONE_CLASS[grp.pos] || ''}`}
                    onClick={() => openGroup(idx)}
                  >
                    {POS_LABELS[grp.pos] || grp.pos || 'Từ vựng'}
                  </button>
                );
              })}
              {primary.register && primary.register !== 'neutral' && (
                <span className="dict-register-pill">
                  {formatRegisterLabel(primary.register)}
                </span>
              )}
            </div>

            {onSaveWordToSet && (
              <div className="dict-bookmark-wrap" ref={bookmarkRef}>
                <button
                  type="button"
                  className={`dict-bookmark-btn ${anyGroupSaved ? 'is-saved' : ''}`}
                  aria-label="Lưu vào bộ từ"
                  aria-expanded={bookmarkOpen}
                  title="Lưu vào bộ từ"
                  onClick={() => {
                    if (sets.length === 0) {
                      toast('Bạn chưa có bộ từ cá nhân nào để lưu. Hãy tạo một bộ từ trước nhé.', { type: 'info' });
                      return;
                    }
                    if (sets.length === 1 && posGroups.length === 1) {
                      handleSaveGroup(posGroups[0], 0);
                      return;
                    }
                    setBookmarkOpen((v) => !v);
                  }}
                >
                  {anyGroupSaved ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
                </button>

                {bookmarkOpen && (
                  <div className="dict-bookmark-popover" role="dialog" aria-label="Lưu từ vào bộ thẻ">
                    {sets.length > 1 && (
                      <div className="dict-bookmark-field">
                        <label htmlFor={setSelectId} className="dict-save-target-label">
                          Chọn bộ từ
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
                    <div className="dict-bookmark-actions">
                      {posGroups.map((grp, idx) => {
                        const saveEntry = buildSaveEntryForGroup(grp);
                        const isSaved = savedKeys.has(getSenseSaveKey(saveEntry, idx, targetSetId));
                        const posLabel = POS_LABELS[grp.pos] || grp.pos || 'Từ vựng';
                        const isOtherWord = grp.word && grp.word.toLowerCase() !== String(primary.word || '').toLowerCase();
                        const targetLabel = isOtherWord ? `${grp.word} · ${posLabel}` : posLabel;
                        return (
                          <button
                            key={`save-${grp.word}-${grp.pos || idx}-${idx}`}
                            type="button"
                            className={`btn btn-sm ${isSaved ? 'btn-secondary' : 'btn-primary'} dict-save-btn`}
                            onClick={() => handleSaveGroup(grp, idx)}
                          >
                            {isSaved ? <Check size={14} /> : <Bookmark size={14} />}
                            <span>
                              {isSaved
                                ? `Đã lưu (${targetLabel})`
                                : posGroups.length > 1
                                  ? `Lưu (${targetLabel})`
                                  : 'Lưu vào bộ từ'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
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
              <span className="dict-ipa-left">
                <span className="dict-accent-tag">US</span>
                <span className="dict-ipa-text">{dualIpa.us || '—'}</span>
              </span>
              <button
                type="button"
                className="dict-speak-btn"
                aria-label={`Nghe giọng Anh-Mỹ của ${primary.word}`}
                onClick={() => playDictionaryAudio(primary.word, { accent: 'us', lemmaId: primary.lemma_id, pos: primary.pos, ipa: dualIpa.us })}
              >
                <Volume2 size={16} />
              </button>
            </div>
            <div className="dict-ipa-item">
              <span className="dict-ipa-left">
                <span className="dict-accent-tag">UK</span>
                <span className="dict-ipa-text">{dualIpa.uk || '—'}</span>
              </span>
              <button
                type="button"
                className="dict-speak-btn"
                aria-label={`Nghe giọng Anh-Anh của ${primary.word}`}
                onClick={() => playDictionaryAudio(primary.word, { accent: 'uk', lemmaId: primary.lemma_id, pos: primary.pos, ipa: dualIpa.uk })}
              >
                <Volume2 size={16} />
              </button>
            </div>
          </div>
          {dualIpa.contrastNoteVi && (
            <p className="dict-hint-line dict-ipa-contrast">{dualIpa.contrastNoteVi}</p>
          )}
        </header>

        {(primaryMeaningVi || overviewVi) && (
          <div className="dict-summary-block">
            {primaryMeaningVi && <p className="dict-meaning-short-vi">{primaryMeaningVi}</p>}
            {overviewVi && <p className="dict-overview-vi">{overviewVi}</p>}
          </div>
        )}

        <div className="dict-pos-groups">
          {posGroups.map((group, idx) => {
            const isExpanded = expandedGroups.has(idx);
            const entry = group.matchedEntry || null;
            const posLabel = POS_LABELS[group.pos] || group.pos || 'Từ vựng';
            const isOtherWord = Boolean(
              group.word && group.word.toLowerCase() !== String(primary.word || '').toLowerCase()
            );
            const showGroupIpa = Boolean(
              entry?.ipa && (entry.ipa !== primary.ipa || isOtherWord)
            );
            const previewVi = group.senses
              .map((s) => String(s.meaning_vi || '').trim())
              .filter(Boolean)
              .join('; ');

            return (
              <section
                key={`pos-group-${group.word}-${group.pos || idx}-${idx}`}
                className={`dict-pos-group ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}
              >
                <div className="dict-pos-group-bar">
                  <button
                    type="button"
                    className="dict-pos-group-toggle"
                    aria-expanded={isExpanded}
                    onClick={() => toggleGroup(idx)}
                  >
                    {isOtherWord && <strong className="dict-pos-group-word">{group.word}</strong>}
                    <span className={`dict-pos-pill ${POS_TONE_CLASS[group.pos] || ''}`}>{posLabel}</span>
                    <span className="dict-pos-count">{group.senses.length} nghĩa</span>
                    {!isExpanded && previewVi && (
                      <span className="dict-pos-preview">{previewVi}</span>
                    )}
                    <span className="dict-pos-chevron" aria-hidden="true">
                      {isExpanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                    </span>
                  </button>
                  {showGroupIpa && (
                    <button
                      type="button"
                      className="dict-sense-speak-mini"
                      onClick={() => playDictionaryAudio(entry.word, { accent: 'uk', lemmaId: entry.lemma_id, pos: entry.pos, ipa: entry.ipa })}
                    >
                      <Volume2 size={14} /> {entry.ipa}
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <>
                    <ol className="dict-sense-ol">
                      {group.senses.map((sense, sIdx) => (
                        <li key={`${group.word}-${group.pos}-${sense.meaning_vi || sense.gloss_en || sIdx}`} className="dict-sense-item">
                          <span className="dict-sense-num" aria-hidden="true">{sIdx + 1}</span>
                          <div className="dict-sense-body">
                            {sense.meaning_vi && (
                              <p className="dict-sense-vi">{sense.meaning_vi}</p>
                            )}
                            {sense.detail_vi && (
                              <p className="dict-meaning-vi is-secondary">{sense.detail_vi}</p>
                            )}
                            {sense.gloss_en && (
                              <p className="dict-meaning-en">{sense.gloss_en}</p>
                            )}
                            {sense.example_en && (
                              <div className="dict-example-box">
                                <div className="dict-example-en-row">
                                  <span>{renderHighlightedExample(sense.example_en, group.word || primary.word)}</span>
                                  <button
                                    type="button"
                                    className="dict-speak-btn small"
                                    aria-label="Nghe câu ví dụ"
                                    onClick={() => playDictionaryAudio(sense.example_en, { accent: 'us' })}
                                  >
                                    <Volume2 size={14} />
                                  </button>
                                </div>
                                {sense.example_vi && <p className="dict-example-vi">{sense.example_vi}</p>}
                              </div>
                            )}
                            {Array.isArray(sense.synonyms) && sense.synonyms.length > 0 && (
                              <p className="dict-sense-syn">
                                <strong>Đồng nghĩa:</strong>{' '}
                                {sense.synonyms.map((syn, synIdx) => (
                                  <React.Fragment key={`${syn.word}-${synIdx}`}>
                                    {synIdx > 0 && ', '}
                                    <button
                                      type="button"
                                      className="dict-syn-inline-btn"
                                      onClick={() => onPickRelated(cleanRelatedTerm(syn.word))}
                                    >
                                      {syn.word}
                                    </button>
                                    {syn.gloss_vi && <span className="dict-syn-gloss"> ({syn.gloss_vi})</span>}
                                  </React.Fragment>
                                ))}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                    {Array.isArray(entry?.antonyms) && entry.antonyms.length > 0 && (
                      <p className="dict-group-antonyms">
                        <strong>Trái nghĩa:</strong>{' '}
                        {entry.antonyms.map((ant, antIdx) => (
                          <React.Fragment key={`ant-${ant}-${antIdx}`}>
                            {antIdx > 0 && ', '}
                            <button
                              type="button"
                              className="dict-syn-inline-btn"
                              onClick={() => onPickRelated(cleanRelatedTerm(ant))}
                            >
                              {ant}
                            </button>
                          </React.Fragment>
                        ))}
                      </p>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>

        {compact && renderSidebarBlocks()}

        {primary.confusables?.length > 0 && (
          <div className="dict-meta-group">
            <h3 className="dict-meta-heading">Từ dễ nhầm lẫn</h3>
            <ul className="dict-confusable-list">
              {primary.confusables.map((cf, i) => (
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
      </article>

      {hasSidebar && (
        <aside className="dict-sidebar" aria-label="Từ liên quan và cụm từ kết hợp">
          {renderSidebarBlocks()}
        </aside>
      )}
    </div>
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
    if (isDuplicateDictionaryCard(targetSet.cards, entry)) {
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
    const workingCards = [...(targetSet.cards || [])];
    const newCards = [];
    for (const entry of entries) {
      const cleanWord = String(entry.word || '').trim();
      if (isDuplicateDictionaryCard(workingCards, entry)) continue;
      const card = {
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
      };
      workingCards.push(card);
      newCards.push(card);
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
