import React, { useState, useEffect, useMemo, useRef, useId, useCallback } from 'react';
import {
  Search,
  X,
  Folder,
  BookOpen,
  Library,
  CornerDownLeft,
  Loader2,
  BookA,
} from 'lucide-react';
import { suggestDictionaryWords } from '../services/dictionaryApi';
import { useModalGuards } from '../hooks/useModalGuards';

export function normalizeCommandText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export function fuzzyMatchScore(query, targetText, keywords = '') {
  const q = normalizeCommandText(query);
  if (!q) return 1;
  const hay = normalizeCommandText(`${targetText} ${keywords}`);
  if (!hay) return 0;

  if (hay === q) return 1000;
  const titleNorm = normalizeCommandText(targetText);
  if (titleNorm.startsWith(q)) return 850 - Math.min(200, titleNorm.length);
  const idx = titleNorm.indexOf(q);
  if (idx >= 0) return 650 - Math.min(200, idx * 4);
  const hayIdx = hay.indexOf(q);
  if (hayIdx >= 0) return 500 - Math.min(150, hayIdx * 2);

  // Token-level match (all words appear)
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((tk) => hay.includes(tk))) {
    return 420;
  }

  // Ordered character subsequence match
  let qi = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let hi = 0; hi < hay.length && qi < q.length; hi++) {
    if (hay[hi] === q[qi]) {
      qi++;
      consecutive++;
      bonus += consecutive * 3;
    } else {
      consecutive = 0;
    }
  }
  if (qi === q.length) {
    return Math.max(10, 220 + Math.min(120, bonus) - Math.min(120, hay.length));
  }
  return 0;
}

export function buildQuickActions({
  theme = 'light',
  dueCount = 0,
  weakCardsCount = 0,
  hasActiveSet = false,
}) {
  return [
    ...(hasActiveSet
      ? [
          {
            id: 'action:shadowing',
            group: 'actions',
            label: '🎤 Luyện nói (Shadowing)',
            subtitle: 'Luyện phát âm & nhại giọng trực tiếp với học phần đang mở',
            keywords: 'shadowing luyen noi phat am mic speaking voice',
            badge: null,
            actionType: 'shadowing',
          },
        ]
      : []),
    {
      id: 'action:hands-free',
      group: 'actions',
      label: '🎧 Nghe rảnh tay (Commute Audio)',
      subtitle: 'Nghe thụ động & gợi nhớ khi di chuyển',
      keywords: 'audio commute nghe ranh tay hands free podcast',
      badge: null,
      actionType: 'hands_free',
    },
    {
      id: 'action:micro-sprint',
      group: 'actions',
      label: '⚡ Ôn nhanh 2 phút (10 từ)',
      subtitle: dueCount > 0 ? `${Math.min(10, dueCount)}/${dueCount} từ ưu tiên đến hạn` : 'Ôn nhanh tối đa 10 từ ưu tiên',
      keywords: 'sprint on nhanh 2 phut 10 tu micro review due',
      badge: dueCount > 0 ? `${Math.min(10, dueCount)} từ` : null,
      actionType: 'micro_sprint',
    },
    {
      id: 'action:weak-words',
      group: 'actions',
      label: '🔥 Từ hay quên',
      subtitle: weakCardsCount > 0 ? `${weakCardsCount} từ quên nhiều lần cần củng cố` : 'Luyện lại các từ có số lần quên cao',
      keywords: 'weak leech tu hay quen kho nho on tap',
      badge: weakCardsCount > 0 ? `${weakCardsCount} từ` : null,
      actionType: 'weak_words',
    },
    {
      id: 'action:analytics',
      group: 'actions',
      label: '📊 Thống kê học tập',
      subtitle: 'Chuỗi ngày học, dự báo ôn tập & mức độ thành thạo',
      keywords: 'analytics thong ke bieu do streak tien do',
      badge: null,
      actionType: 'analytics',
    },
    {
      id: 'action:create-set',
      group: 'actions',
      label: '➕ Tạo học phần mới',
      subtitle: 'Tự nhập bộ từ vựng mới',
      keywords: 'create new set tao hoc phan bo tu moi alt+n',
      badge: 'Alt+N',
      isKbdBadge: true,
      actionType: 'create_set',
    },
    {
      id: 'action:import',
      group: 'actions',
      label: '📥 Import từ vựng',
      subtitle: 'Nhập từ Quizlet, Google Sheets hoặc văn bản',
      keywords: 'import nhap quizlet sheet csv tsv alt+i',
      badge: 'Alt+I',
      isKbdBadge: true,
      actionType: 'import',
    },
    {
      id: 'action:toggle-theme',
      group: 'actions',
      label: '🌓 Đổi sáng / tối',
      subtitle: theme === 'dark' ? 'Đang dùng giao diện Tối — chuyển sang Sáng' : 'Đang dùng giao diện Sáng — chuyển sang Tối',
      keywords: 'theme dark light sang toi giao dien mau',
      badge: theme === 'dark' ? 'Tối' : 'Sáng',
      actionType: 'toggle_theme',
    },
  ];
}

export function buildPaletteSections({
  query = '',
  folders = [],
  sets = [],
  enrolledLibrarySets = [],
  dictSuggestions = [],
  theme = 'light',
  dueCount = 0,
  weakCardsCount = 0,
  hasActiveSet = false,
}) {
  const trimmed = String(query || '').trim();
  const hasQuery = trimmed.length > 0;
  const sections = [];

  // 1. Live Dictionary Hits (prioritized when user is searching)
  const dictItems = [];
  const seenDictTerms = new Set();
  for (const item of Array.isArray(dictSuggestions) ? dictSuggestions : []) {
    const term = String(item?.term || item?.word || '').trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seenDictTerms.has(key)) continue;
    seenDictTerms.add(key);
    dictItems.push({
      id: `dict:${item.lemma_id || key}`,
      group: 'dictionary',
      label: term,
      ipa: item.ipa || item.ipa_us || '',
      pos: item.pos || '',
      cefr: item.cefr || '',
      subtitle: item.meaning || item.short_meaning_vi || item.meaning_vi || '',
      term,
      actionType: 'dictionary',
    });
  }

  if (
    hasQuery &&
    trimmed.length >= 2 &&
    /^[a-zA-Z][a-zA-Z\s'-]{1,40}$/.test(trimmed) &&
    !seenDictTerms.has(trimmed.toLowerCase())
  ) {
    dictItems.push({
      id: `dict:direct:${trimmed.toLowerCase()}`,
      group: 'dictionary',
      label: `Tra từ điển “${trimmed}”`,
      subtitle: `Mở trang từ điển /tu-dien/${encodeURIComponent(trimmed)}`,
      term: trimmed,
      actionType: 'dictionary',
    });
  }

  if (dictItems.length > 0) {
    sections.push({
      id: 'dictionary',
      title: 'Từ điển',
      items: dictItems,
    });
  }

  // 2. Quick Actions
  const rawActions = buildQuickActions({ theme, dueCount, weakCardsCount, hasActiveSet });
  const matchedActions = rawActions
    .map((item) => ({ item, score: fuzzyMatchScore(trimmed, item.label, `${item.subtitle} ${item.keywords}`) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  if (matchedActions.length > 0) {
    sections.push({
      id: 'actions',
      title: 'Lệnh nhanh',
      items: matchedActions,
    });
  }

  // 3. Personal & Enrolled Library Sets
  const setCandidates = [];
  for (const s of Array.isArray(sets) ? sets : []) {
    if (!s || !s.id) continue;
    const score = fuzzyMatchScore(trimmed, s.title || '', s.description || '');
    if (score > 0) {
      setCandidates.push({
        score: score + 5,
        item: {
          id: `set:${s.id}`,
          group: 'sets',
          label: s.title || 'Bộ từ chưa đặt tên',
          subtitle: `${Array.isArray(s.cards) ? s.cards.length : 0} thẻ • Bộ của tôi`,
          badge: null,
          setId: s.id,
          actionType: 'personal_set',
        },
      });
    }
  }
  for (const lib of Array.isArray(enrolledLibrarySets) ? enrolledLibrarySets : []) {
    if (!lib || !lib.id) continue;
    const score = fuzzyMatchScore(trimmed, lib.title || '', `${lib.description || ''} ${lib.cefrBand || ''} ${lib.track || ''}`);
    if (score > 0) {
      const count = Array.isArray(lib.cards) ? lib.cards.length : (lib.lemmaCount || 0);
      setCandidates.push({
        score,
        item: {
          id: `lib:${lib.id}`,
          group: 'sets',
          label: lib.title || 'Bộ từ thư viện',
          subtitle: `${count} thẻ • Thư viện đang học`,
          badge: lib.cefrBand || 'Thư viện',
          librarySet: lib,
          actionType: 'library_set',
        },
      });
    }
  }

  setCandidates.sort((a, b) => b.score - a.score);
  const visibleSets = (hasQuery ? setCandidates.slice(0, 8) : setCandidates.slice(0, 5)).map((x) => x.item);
  if (visibleSets.length > 0) {
    sections.push({
      id: 'sets',
      title: hasQuery ? 'Học phần khớp' : 'Học phần gần đây',
      items: visibleSets,
    });
  }

  // 4. Folders
  const folderCandidates = [];
  for (const f of Array.isArray(folders) ? folders : []) {
    if (!f || !f.id) continue;
    const score = fuzzyMatchScore(trimmed, f.name || '', f.description || '');
    if (score > 0) {
      folderCandidates.push({
        score,
        item: {
          id: `folder:${f.id}`,
          group: 'folders',
          label: f.name || 'Thư mục',
          subtitle: `${Array.isArray(f.setIds) ? f.setIds.length : 0} học phần`,
          folderId: f.id,
          actionType: 'folder',
        },
      });
    }
  }
  folderCandidates.sort((a, b) => b.score - a.score);
  const visibleFolders = (hasQuery ? folderCandidates.slice(0, 5) : folderCandidates.slice(0, 3)).map((x) => x.item);
  if (visibleFolders.length > 0) {
    sections.push({
      id: 'folders',
      title: 'Thư mục',
      items: visibleFolders,
    });
  }

  return sections;
}

export default function CommandPaletteModal({
  isOpen,
  onClose,
  folders = [],
  sets = [],
  enrolledLibrarySets = [],
  theme = 'light',
  dueCount = 0,
  weakCardsCount = 0,
  hasActiveSet = false,
  onSelectSet,
  onSelectLibrarySet,
  onSelectFolder,
  onLookupDictionary,
  onOpenShadowing,
  onOpenHandsFree,
  onStartMicroSprint,
  onStartWeakWords,
  onOpenAnalytics,
  onOpenCreateSet,
  onOpenImport,
  onToggleTheme,
}) {
  useModalGuards(isOpen, onClose, { closeOnEsc: false });

  const [query, setQuery] = useState('');
  const [dictSuggestions, setDictSuggestions] = useState([]);
  const [isDictLoading, setIsDictLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef(null);
  const listRef = useRef(null);
  const dictSeqRef = useRef(0);
  const dictTimerRef = useRef(null);
  const listboxId = useId();
  const titleId = useId();

  // Focus search box whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setDictSuggestions([]);
    setActiveIndex(0);
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [isOpen]);

  // Debounced live dictionary search against /api/dict/suggest
  useEffect(() => {
    clearTimeout(dictTimerRef.current);
    const trimmed = query.trim();
    if (!isOpen || trimmed.length < 2) {
      dictSeqRef.current += 1;
      setDictSuggestions([]);
      setIsDictLoading(false);
      return undefined;
    }

    setIsDictLoading(true);
    dictTimerRef.current = setTimeout(async () => {
      const seq = ++dictSeqRef.current;
      try {
        const items = await suggestDictionaryWords(trimmed, 6);
        if (seq !== dictSeqRef.current) return;
        setDictSuggestions(Array.isArray(items) ? items : []);
      } catch {
        if (seq !== dictSeqRef.current) return;
        setDictSuggestions([]);
      } finally {
        if (seq === dictSeqRef.current) {
          setIsDictLoading(false);
        }
      }
    }, 180);

    return () => {
      clearTimeout(dictTimerRef.current);
    };
  }, [query, isOpen]);

  const sections = useMemo(
    () =>
      buildPaletteSections({
        query,
        folders,
        sets,
        enrolledLibrarySets,
        dictSuggestions,
        theme,
        dueCount,
        weakCardsCount,
        hasActiveSet,
      }),
    [query, folders, sets, enrolledLibrarySets, dictSuggestions, theme, dueCount, weakCardsCount, hasActiveSet]
  );

  const flatItems = useMemo(
    () => sections.flatMap((section) => section.items),
    [sections]
  );

  // Clamp active index when item count shrinks
  useEffect(() => {
    setActiveIndex((prev) => {
      if (flatItems.length === 0) return -1;
      if (prev < 0) return 0;
      if (prev >= flatItems.length) return flatItems.length - 1;
      return prev;
    });
  }, [flatItems.length]);

  // Keep keyboard-selected row visible in scroll container
  useEffect(() => {
    if (activeIndex < 0 || !listRef.current) return;
    const activeEl = listRef.current.querySelector(`[data-cmd-index="${activeIndex}"]`);
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const executeItem = useCallback(
    (item) => {
      if (!item) return;
      onClose?.();
      switch (item.actionType) {
        case 'shadowing':
          onOpenShadowing?.();
          break;
        case 'hands_free':
          onOpenHandsFree?.();
          break;
        case 'micro_sprint':
          onStartMicroSprint?.();
          break;
        case 'weak_words':
          onStartWeakWords?.();
          break;
        case 'analytics':
          onOpenAnalytics?.();
          break;
        case 'create_set':
          onOpenCreateSet?.();
          break;
        case 'import':
          onOpenImport?.();
          break;
        case 'toggle_theme':
          onToggleTheme?.();
          break;
        case 'personal_set':
          onSelectSet?.(item.setId);
          break;
        case 'library_set':
          onSelectLibrarySet?.(item.librarySet);
          break;
        case 'folder':
          onSelectFolder?.(item.folderId);
          break;
        case 'dictionary':
          onLookupDictionary?.(item.term);
          break;
        default:
          break;
      }
    },
    [
      onClose,
      onOpenShadowing,
      onOpenHandsFree,
      onStartMicroSprint,
      onStartWeakWords,
      onOpenAnalytics,
      onOpenCreateSet,
      onOpenImport,
      onToggleTheme,
      onSelectSet,
      onSelectLibrarySet,
      onSelectFolder,
      onLookupDictionary,
    ]
  );

  const handleInputKeyDown = (e) => {
    if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown') {
      if (flatItems.length === 0) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev >= flatItems.length - 1 ? 0 : prev + 1));
    } else if (e.key === 'ArrowUp') {
      if (flatItems.length === 0) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? flatItems.length - 1 : prev - 1));
    } else if (e.key === 'Home') {
      if (flatItems.length === 0) return;
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      if (flatItems.length === 0) return;
      e.preventDefault();
      setActiveIndex(flatItems.length - 1);
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0 && flatItems[activeIndex]) {
        e.preventDefault();
        executeItem(flatItems[activeIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose?.();
    }
  };

  if (!isOpen) return null;

  const activeItem = activeIndex >= 0 ? flatItems[activeIndex] : null;
  const activeOptionId = activeItem ? `${listboxId}-opt-${activeIndex}` : undefined;

  let runningIndex = 0;

  return (
    <div
      className="modal-backdrop cmd-palette-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="cmd-palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="sr-only">
          Bảng lệnh &amp; tìm kiếm nhanh
        </h2>

        <div className="cmd-palette-search-bar">
          <Search size={18} className="cmd-palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Tìm bộ từ, thư mục, tra từ điển hoặc lệnh nhanh..."
            aria-label="Tìm bộ từ, thư mục, tra từ điển hoặc lệnh nhanh"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={flatItems.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            enterKeyHint="search"
          />
          {isDictLoading && (
            <Loader2 size={16} className="cmd-palette-spinner spin-animate" aria-hidden="true" />
          )}
          {query && (
            <button
              type="button"
              className="cmd-palette-clear-btn"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Xóa từ khóa tìm kiếm"
            >
              <X size={16} />
            </button>
          )}
          <button
            type="button"
            className="cmd-palette-close-btn"
            onClick={onClose}
            aria-label="Đóng bảng lệnh"
          >
            <span className="cmd-palette-esc-kbd" aria-hidden="true">Esc</span>
            <X size={18} className="cmd-palette-close-icon" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={listRef}
          id={listboxId}
          className="cmd-palette-results"
          role="listbox"
          aria-label="Kết quả tìm kiếm và lệnh nhanh"
        >
          {sections.length === 0 ? (
            <div className="cmd-palette-empty">
              Không tìm thấy kết quả phù hợp cho “{query.trim()}”.
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.id} className="cmd-palette-group" role="group" aria-label={section.title}>
                <div className="cmd-palette-group-title">{section.title}</div>
                {section.items.map((item) => {
                  const idx = runningIndex++;
                  const isActive = idx === activeIndex;
                  const optionId = `${listboxId}-opt-${idx}`;
                  return (
                    <button
                      key={item.id}
                      id={optionId}
                      data-cmd-index={idx}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`cmd-palette-item ${isActive ? 'is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeItem(item)}
                    >
                      <span className="cmd-palette-item-leading" aria-hidden="true">
                        {item.actionType === 'folder' ? (
                          <Folder size={16} />
                        ) : item.actionType === 'personal_set' ? (
                          <BookOpen size={16} />
                        ) : item.actionType === 'library_set' ? (
                          <Library size={16} />
                        ) : item.actionType === 'dictionary' ? (
                          <BookA size={16} />
                        ) : null}
                      </span>

                      <span className="cmd-palette-item-main">
                        <span className="cmd-palette-item-title-row">
                          <span className="cmd-palette-item-title">{item.label}</span>
                          {item.ipa && <span className="cmd-palette-item-ipa">{item.ipa}</span>}
                          {item.pos && <span className="cmd-palette-item-tag">{item.pos}</span>}
                          {item.cefr && <span className="cmd-palette-item-tag is-cefr">{item.cefr}</span>}
                        </span>
                        {item.subtitle && (
                          <span className="cmd-palette-item-sub">{item.subtitle}</span>
                        )}
                      </span>

                      {item.badge && (
                        <span className={`cmd-palette-item-badge ${item.isKbdBadge ? 'is-kbd-badge touch-hide-kbd' : ''}`}>
                          {item.badge}
                        </span>
                      )}
                      {isActive && (
                        <CornerDownLeft size={14} className="cmd-palette-enter-icon touch-hide-kbd" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="cmd-palette-footer" aria-hidden="true">
          <span><kbd>↑↓</kbd> Di chuyển</span>
          <span><kbd>↵</kbd> Chọn</span>
          <span><kbd>Esc</kbd> Đóng</span>
        </div>
      </div>
    </div>
  );
}
