import React, { useState, useEffect, useMemo } from 'react';
import { Volume2, Star, Trash2, Plus, Search, Sparkles, Check, Image as ImageIcon, Loader2, Edit2, Languages } from 'lucide-react';
import { playAudio, fetchBatchPhonetics, suggestWord, translateExample, generateSenseExamples } from '../services/api';
import { parseCardTerm, parseDefinitionContent, resolvePos, sanitizeDisplayIpa } from '../services/termParser';
import { buildEditedCardPatch, resolveCardMeanings } from '../services/cardMeaningResolver';
import { getCardSrsSummary } from '../services/srsEngine';
import { getAppSettings } from '../services/storage';
import { findExistingExamples } from '../services/exampleMatcher';
import { toast } from '../services/toast';
import { useConfirm } from './ConfirmProvider';
import TermAutocompleteInput from './TermAutocompleteInput';
import { saveCustomWord } from '../services/dictionaryService';
import { lookupWiktionary } from '../services/wiktionaryService.js';
import BatchFillModal from './BatchFillModal.jsx';

const POS_OPTIONS = [
  { tag: 'n', label: 'danh từ' },
  { tag: 'v', label: 'động từ' },
  { tag: 'adj', label: 'tính từ' },
  { tag: 'adv', label: 'trạng từ' },
  { tag: 'phr v', label: 'cụm ĐT' },
  { tag: 'idiom', label: 'thành ngữ' },
  { tag: 'prep', label: 'giới từ' },
];

const normalizeSearchText = (s) => (s || '').trim().toLowerCase().normalize('NFC');

function TermsList({
  cards = [],
  set = null,
  onSaveSet,
  onToggleStar,
  onDeleteCard,
  onAddCard,
  onUpdateCard,
  onUpdateCardIpa,
  onOpenSettings,
}) {
  const [filterStarred, setFilterStarred] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [playingId, setPlayingId] = useState(null);
  const [loadingIpaId, setLoadingIpaId] = useState(null);
  const [translatingCardId, setTranslatingCardId] = useState(null);
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);

  // Edit card state
  const [editingCardId, setEditingCardId] = useState(null);
  const [editingCardOriginSetId, setEditingCardOriginSetId] = useState(null);
  const [editWord, setEditWord] = useState('');
  const [editPos, setEditPos] = useState('');
  const [editDef, setEditDef] = useState('');
  const [editIpa, setEditIpa] = useState('');
  const [editExample, setEditExample] = useState('');
  const [editExampleVi, setEditExampleVi] = useState('');
  const [loadingEditIpa, setLoadingEditIpa] = useState(false);

  // New card inline form state
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newTerm, setNewTerm] = useState('');
  const [newPos, setNewPos] = useState('');
  const [newDef, setNewDef] = useState('');
  const [newIpa, setNewIpa] = useState('');
  const [newExample, setNewExample] = useState('');
  const [newImageUrl, setNewImageUrl] = useState('');
  const [senses, setSenses] = useState([]);
  const [selectedSenseId, setSelectedSenseId] = useState('');

  // AI suggestion state
  const [suggestion, setSuggestion] = useState(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);

  // Cửa sổ hiển thị list: chỉ render 50 hàng đầu, nút "Hiển thị thêm" nới thêm 50
  const INITIAL_VISIBLE = 50;
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);

  // Real-time matching for existing library examples (0ms instant)
  const existingExamples = useMemo(() => {
    if (!isAddingNew || !newTerm.trim() || newTerm.trim().length < 2) return [];
    const cleanWord = newTerm.split('\n')[0].replace(/\([^)]*\)/g, '').trim();
    if (!cleanWord || cleanWord.length < 2) return [];
    try {
      return findExistingExamples(cleanWord, null, newPos);
    } catch {
      return [];
    }
  }, [newTerm, newPos, isAddingNew]);

  const { confirmDialog } = useConfirm();

  // Auto-fill IPA & dictionary lookup onBlur or word select (0 AI tokens, offline / free API)
  const handleTermBlurOrSelect = async (wordToLookup) => {
    const raw = (wordToLookup || newTerm || '').trim();
    if (!raw) return;
    const cleanWord = raw.split('\n')[0].replace(/\([^)]*\)/g, '').trim().toLowerCase();
    if (!cleanWord) return;

    // ponytail: chạy song song IPA + Wiktionary (đã lọc sense có ví dụ), bỏ dictionaryapi.dev ở giữa cho nhanh
    const [pMap, wData] = await Promise.all([
      !newIpa.trim() ? fetchBatchPhonetics([cleanWord]).catch(() => null) : Promise.resolve(null),
      lookupWiktionary(cleanWord).catch(() => null),
    ]);

    if (pMap && pMap[cleanWord]) {
      setNewIpa(pMap[cleanWord]);
    }

    // 3. Vietnamese Wiktionary senses
    try {
      if (wData) {
        if (!newIpa.trim()) {
          setNewIpa(wData.ipa || newIpa);
        }
        setSenses(wData.senses || []);
        if (!newDef.trim() && wData.primarySense) {
          setNewDef(wData.primarySense.definition || '');
          if (!newPos && wData.primarySense.pos) {
            setNewPos(wData.primarySense.pos);
          }
          setNewExample(wData.primarySense.example || '');
          setSelectedSenseId(wData.primarySense.id || '');
        } else if (!newPos && wData.primarySense?.pos) {
          setNewPos(wData.primarySense.pos);
        } else {
          setSelectedSenseId('');
        }

        // Nếu các nét nghĩa chưa có ví dụ, gọi Groq sinh ví dụ tự động
        if (wData.senses && wData.senses.length > 0 && wData.senses.some((s) => !s.example || !s.example.trim())) {
          generateSenseExamples(cleanWord, wData.senses)
            .then((genList) => {
              if (!genList || genList.length === 0) return;
              const exMap = new Map(genList.map((g) => [g.id, g]));
              setSenses((prevSenses) =>
                prevSenses.map((s) => {
                  const found = exMap.get(s.id);
                  if (found && (!s.example || !s.example.trim())) {
                    return { ...s, example: found.en, example_vi: found.vi };
                  }
                  return s;
                })
              );
              setNewExample((prevEx) => {
                if (!prevEx.trim() && genList[0]?.en) {
                  return genList[0].en;
                }
                return prevEx;
              });
            })
            .catch(() => {});
        }
      } else {
        setSenses([]);
        setSelectedSenseId('');
      }
    } catch (err) {
      setSenses([]);
      setSelectedSenseId('');
    }
  };

  const handleSelectSense = (sense) => {
    if (!sense) return;
    setNewDef(sense.definition || '');
    if (sense.pos) {
      setNewPos(sense.pos);
    }
    if (sense.example) {
      setNewExample(sense.example);
    }
    setSelectedSenseId(sense.id || '');

    // Tự động cuộn và tạo hiệu ứng trỏ đến đúng ô câu ví dụ
    setTimeout(() => {
      const exEl = document.getElementById('new-example-input');
      if (exEl) {
        exEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        exEl.classList.add('highlight-pulse');
        setTimeout(() => exEl.classList.remove('highlight-pulse'), 1000);
      }
    }, 60);
  };

  // Manual AI suggest trigger (Only called when user explicitly clicks "Gợi ý AI")
  const handleManualAiSuggest = async () => {
    const term = newTerm.trim();
    if (!term) return;
    setLoadingSuggestion(true);
    try {
      const res = await suggestWord(term);
      if (res) {
        setSuggestion(res);
      }
    } catch (err) {
      toast('Không lấy được gợi ý AI. Kiểm tra kết nối mạng hoặc mã API trong Cài đặt.', { type: 'error', key: 'ai-suggest' });
    } finally {
      setLoadingSuggestion(false);
    }
  };

  const handleApplySuggestion = () => {
    if (!suggestion) return;
    const formattedTerm = suggestion.pos
      ? `${suggestion.term} (${suggestion.pos})\n${suggestion.example}`
      : `${suggestion.term}\n${suggestion.example}`;
    setNewTerm(formattedTerm);
    if (suggestion.pos) {
      setNewPos(suggestion.pos);
    }
    setNewDef(suggestion.definition || newDef);
    setNewIpa(suggestion.ipa || newIpa);
    if (suggestion.example) setNewExample(suggestion.example);
    setSuggestion(null);
  };

  const handlePlayWord = async (id, text) => {
    if (!text || playingId) return;
    setPlayingId(id);
    try {
      await playAudio(text);
    } catch (e) {
      toast('Không phát được âm thanh. Kiểm tra SPEECH_KEY hoặc kết nối mạng.', { type: 'error', key: 'tts' });
    } finally {
      setPlayingId(null);
    }
  };

  const handleTranslateRowExample = async (card, sentence) => {
    if (!card || !sentence || translatingCardId === card.id) return;
    setTranslatingCardId(card.id);
    try {
      const viTranslation = await translateExample(sentence);
      if (viTranslation && onUpdateCard) {
        onUpdateCard({
          ...card,
          example_vi: viTranslation,
        });
      }
    } catch (err) {
      console.error('Translation error in TermsList:', err);
      toast(err.message || 'Không thể dịch lúc này.', { type: 'error', key: 'translate' });
    } finally {
      setTranslatingCardId(null);
    }
  };

  const handleCreateIpa = async (card, e) => {
    if (e) e.stopPropagation();
    if (!card || loadingIpaId === card.id) return;

    setLoadingIpaId(card.id);
    try {
      const cleanWord = parseCardTerm(card.term)?.cleanWord || card.term;
      const phoneticsMap = await fetchBatchPhonetics([card.term, cleanWord]);
      const ipa = phoneticsMap[card.term] || phoneticsMap[cleanWord] || '';
      if (ipa && onUpdateCardIpa) {
        onUpdateCardIpa(card.id, ipa, card.originSetId || card.setId || null);
      } else if (!ipa) {
        toast('Không tìm thấy phiên âm offline cho từ này. Hãy thêm mã kết nối AI trong Cài đặt để AI tự động tạo phiên âm.', { type: 'error', key: 'ipa' });
      }
    } catch (err) {
      toast('Không tạo được phiên âm cho từ này. Kiểm tra kết nối mạng.', { type: 'error', key: 'ipa' });
    } finally {
      setLoadingIpaId(null);
    }
  };

  const handleDeleteCardClick = async (card) => {
    const isReadOnlyLibraryCard = Boolean(
      set?.isLibrarySet || card?.isLibraryCard || card?.originSetId === '__library__'
    );
    if (isReadOnlyLibraryCard) {
      if (onDeleteCard) onDeleteCard(card.id, card.originSetId || card.setId || null);
      return;
    }
    const ok = await confirmDialog({
      title: 'Xóa từ',
      message: `Xóa từ "${card.term}" khỏi học phần? Hành động này không thể hoàn tác.`,
      confirmLabel: 'Xóa',
    });
    if (ok) {
      const deleted = onDeleteCard(card.id, card.originSetId || card.setId || null);
      if (deleted !== false) {
        toast(`Đã xóa từ "${card.term}" thành công.`, { type: 'success', key: 'delete_card' });
      }
    }
  };

  const handleSaveNewCard = (e) => {
    e.preventDefault();
    if (!newTerm.trim() || !newDef.trim()) return;

    const lines = newTerm.trim().split(/\r?\n/);
    const rawHead = lines[0] || '';
    const cleanWord = rawHead.replace(/\([^)]*\)/g, '').trim();
    if (cleanWord) {
      saveCustomWord(cleanWord);
    }

    const finalHead = newPos ? `${cleanWord} (${newPos})` : rawHead;
    const finalTerm = lines.length > 1 ? `${finalHead}\n${lines.slice(1).join('\n')}` : finalHead;

    if (onAddCard) {
      onAddCard({
        id: 'c-' + Date.now(),
        term: finalTerm,
        pos: newPos || null,
        ipa: newIpa.trim(),
        definition: newDef.trim(),
        example: newExample.trim(),
        imageUrl: newImageUrl || '',
        isStarred: false,
      });
      toast(`Đã thêm từ mới "${cleanWord || rawHead}"!`, { type: 'success', key: 'add_card' });
    }

    setNewTerm('');
    setNewPos('');
    setNewDef('');
    setNewIpa('');
    setNewExample('');
    setNewImageUrl('');
    setSuggestion(null);
    setSenses([]);
    setSelectedSenseId('');
    setIsAddingNew(false);
  };

  const handleCancelNew = () => {
    setNewTerm('');
    setNewPos('');
    setNewDef('');
    setNewIpa('');
    setNewExample('');
    setNewImageUrl('');
    setSuggestion(null);
    setSenses([]);
    setSelectedSenseId('');
    setIsAddingNew(false);
  };

  const handleStartEdit = (card) => {
    setEditingCardId(card.id);
    setEditingCardOriginSetId(card.originSetId || card.setId || null);
    const parsed = parseCardTerm(card.term);
    const clean = parsed.cleanWord || card.term;
    setEditWord(clean);
    setEditPos(parsed.pos?.tag || resolvePos(card.pos)?.tag || '');
    setEditDef(card.definition || '');
    setEditIpa(card.ipa || '');
    setEditExample(card.example || parsed.exampleText || '');
    setEditExampleVi(card.example_vi || '');

    // Tự động bù phiên âm nếu từ chưa có IPA (0 token, tra CMUdict offline)
    if (!card.ipa && clean) {
      fetchBatchPhonetics([clean])
        .then((pMap) => {
          if (pMap && pMap[clean]) {
            setEditIpa((curr) => curr || pMap[clean]);
          }
        })
        .catch(() => {});
    }
  };

  const handleCancelEdit = () => {
    setEditingCardId(null);
    setEditingCardOriginSetId(null);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editWord.trim() || !editDef.trim()) return;
    const finalTerm = editPos ? `${editWord.trim()} (${editPos})` : editWord.trim();
    let finalIpa = editIpa.trim();

    if (!finalIpa) {
      try {
        const pMap = await fetchBatchPhonetics([editWord.trim()]);
        if (pMap && pMap[editWord.trim()]) {
          finalIpa = pMap[editWord.trim()];
        }
      } catch (err) {
        // non-blocking
      }
    }

    if (onUpdateCard) {
      const prevCard = Array.isArray(cards)
        ? (cards.find(
          (c) => c.id === editingCardId
            && (editingCardOriginSetId == null
              || (c.originSetId || c.setId || null) === editingCardOriginSetId)
        ) || cards.find((c) => c.id === editingCardId))
        : null;
      const updated = onUpdateCard(
        buildEditedCardPatch(prevCard, {
          id: editingCardId,
          ...(editingCardOriginSetId ? { originSetId: editingCardOriginSetId } : {}),
          term: finalTerm,
          pos: editPos || null,
          definition: editDef.trim(),
          ipa: finalIpa,
          example: editExample.trim(),
          example_vi: editExampleVi.trim(),
        })
      );
      if (updated !== false) {
        toast(`Đã cập nhật từ "${editWord.trim()}"!`, { type: 'success', key: 'update_card' });
      }
    }
    setEditingCardId(null);
    setEditingCardOriginSetId(null);
  };

  // Keyboard shortcut to open Add Card form (Key 'A' or 'N')
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable
      ) {
        if (e.key === 'Escape' && isAddingNew) {
          handleCancelNew();
        }
        return;
      }

      if (e.altKey && (e.key === 'a' || e.key === 'A' || e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        setIsAddingNew(true);
        setTimeout(() => {
          const formEl = document.getElementById('add-term-form');
          if (formEl) {
            formEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            formEl.querySelector('input')?.focus();
          }
        }, 50);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAddingNew]);

  const filteredCards = useMemo(() => {
    if (!Array.isArray(cards)) return [];
    return cards.filter((card) => {
      if (!card || typeof card !== 'object' || !card.id) return false;
      if (filterStarred && !card.isStarred) return false;
      if (searchQuery.trim()) {
        const q = normalizeSearchText(searchQuery);
        const matchTerm = normalizeSearchText(card.term || '').includes(q);
        const matchDef = normalizeSearchText(card.definition || '').includes(q);
        return matchTerm || matchDef;
      }
      return true;
    });
  }, [cards, filterStarred, searchQuery]);

  // Đổi bộ lọc/tìm kiếm -> về window 50 đầu
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE);
  }, [searchQuery, filterStarred]);

  const visibleCards = filteredCards.slice(0, visibleCount);

  return (
    <div className="terms-section">
      <div className="terms-header">
        <div className="terms-title">
          <span>Danh sách từ vựng</span>
          <span className="terms-count-badge">
            {searchQuery.trim() || filterStarred
              ? `Tìm thấy ${filteredCards.length} / ${cards.length} từ`
              : `${cards.length} từ`}
          </span>
        </div>

        <div className="terms-filter-actions">
          {/* Search Box */}
          <div className="terms-search-wrap" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search
              size={16}
              style={{ position: 'absolute', left: 12, color: 'var(--text-secondary)' }}
            />
            <input
              type="text"
              placeholder="Tìm kiếm từ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="form-input terms-search-input"
              style={{ paddingLeft: 42, paddingRight: 12, height: 38 }}
            />
          </div>

          {/* Filter Starred */}
          <button
            type="button"
            className={`btn terms-btn-filter ${filterStarred ? 'btn-primary' : 'btn-secondary'}`}
            style={{ height: 38 }}
            onClick={() => setFilterStarred(!filterStarred)}
            title="Lọc các từ có gắn sao"
          >
            <Star size={16} fill={filterStarred ? '#ffffff' : 'none'} />
            <span>{filterStarred ? 'Đang lọc sao' : 'Từ có sao'}</span>
          </button>

          {/* Batch Fill Missing Examples (Chỉ hiển thị khi có từ bị khuyết ví dụ) */}
          {cards.filter((c) => !c.example || !String(c.example).trim()).length > 0 && (
            <button
              type="button"
              className="btn btn-secondary terms-btn-batch-fill"
              style={{
                height: 38,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                color: '#f59e0b',
                borderColor: 'rgba(245, 158, 11, 0.4)',
                background: 'rgba(245, 158, 11, 0.08)',
                fontWeight: 600,
              }}
              onClick={() => setIsBatchModalOpen(true)}
              title={`Bổ sung ${cards.filter((c) => !c.example || !String(c.example).trim()).length} câu ví dụ còn thiếu bằng AI`}
            >
              <Sparkles size={16} />
              <span>+ Ví dụ ({cards.filter((c) => !c.example || !String(c.example).trim()).length})</span>
            </button>
          )}

          {/* Add card */}
          <button
            type="button"
            className="btn btn-secondary terms-btn-add"
            style={{ height: 38 }}
            onClick={() => setIsAddingNew(!isAddingNew)}
            title="Thêm từ mới vào học phần (Phím Alt+A hoặc Alt+N)"
          >
            <Plus size={16} />
            <span>Thêm từ</span>
            <span className="kbd" style={{ marginLeft: 6, fontSize: 11, padding: '1px 5px' }}>A</span>
          </button>
        </div>
      </div>

      {/* Inline Add Card Form */}
      {isAddingNew && (
        <form
          id="add-term-form"
          onSubmit={handleSaveNewCard}
          style={{
            background: 'var(--bg-secondary)',
            border: '1px solid var(--accent-blue)',
            borderRadius: 'var(--radius-md)',
            padding: 20,
            marginBottom: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            scrollMarginTop: 80,
          }}
        >
          <div className="terms-add-form-grid">
            <div className="form-group">
              <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Từ tiếng Anh (*)</span>
                {newPos && (
                  <span className="pos-pill-badge" style={{ fontSize: 11, padding: '1px 6px' }}>
                    <span className="pos-tag">({newPos})</span>
                  </span>
                )}
              </label>
              <TermAutocompleteInput
                value={newTerm}
                onChange={(val) => {
                  const parsed = parseCardTerm(val);
                  if (parsed.pos) {
                    setNewTerm(parsed.cleanWord);
                    setNewPos(parsed.pos.tag);
                  } else {
                    setNewTerm(val);
                  }
                }}
                onSelectWord={(word) => {
                  const parsed = parseCardTerm(word);
                  if (parsed.pos) {
                    setNewTerm(parsed.cleanWord);
                    setNewPos(parsed.pos.tag);
                  } else {
                    setNewTerm(word);
                  }
                  handleTermBlurOrSelect(word);
                }}
                onBlur={() => handleTermBlurOrSelect(newTerm)}
                placeholder="Ví dụ: river, extraordinary..."
                autoFocus
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">Cách đọc (tùy chọn)</label>
              <input
                type="text"
                className="form-input"
                placeholder="Ví dụ: /ɪkˈstrɔː.dɪn.ər.i/"
                value={newIpa}
                onChange={(e) => setNewIpa(e.target.value)}
              />
            </div>
          </div>

          {/* Quick POS Selector Pills */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" style={{ marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>Loại từ (Part of Speech)</span>
              {newPos && (
                <button
                  type="button"
                  onClick={() => setNewPos('')}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-secondary)',
                    fontSize: 11,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    padding: 0,
                  }}
                >
                  Bỏ chọn ({newPos})
                </button>
              )}
            </label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {POS_OPTIONS.map((p) => {
                const isSelected = newPos === p.tag;
                return (
                  <button
                    key={p.tag}
                    type="button"
                    onClick={() => setNewPos(isSelected ? '' : p.tag)}
                    style={{
                      background: isSelected ? 'var(--accent-blue)' : 'var(--bg-card)',
                      color: isSelected ? '#ffffff' : 'var(--text-secondary)',
                      border: `1px solid ${isSelected ? 'var(--accent-blue)' : 'var(--border-subtle)'}`,
                      borderRadius: 6,
                      padding: '4px 10px',
                      fontSize: 12,
                      fontWeight: isSelected ? 700 : 500,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                    title={`Chọn loại từ (${p.tag}) - ${p.label}`}
                  >
                    <strong>({p.tag})</strong> {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* AI Real-time Suggestion Card */}
          {suggestion && (
            <div className="ai-suggestion-panel">
              <div className="ai-suggestion-header">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={16} /> Gợi ý AI cho từ "{suggestion.term}":
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '4px 12px', fontSize: 12, height: 28 }}
                  onClick={handleApplySuggestion}
                  title="Áp dụng toàn bộ định nghĩa, phiên âm và câu ví dụ vào thẻ"
                >
                  <Sparkles size={13} /> Áp dụng gợi ý (1-Chạm)
                </button>
              </div>

              <div className="ai-suggestion-content">
                <div className="ai-suggestion-tags">
                  {suggestion.pos && (
                    <span className="pos-pill-badge">
                      <span className="pos-tag">({suggestion.pos})</span>
                    </span>
                  )}
                  {suggestion.ipa && (
                    <span className="term-ipa-badge">{suggestion.ipa}</span>
                  )}
                  <span className="ai-suggestion-def">{suggestion.definition}</span>
                </div>

                {suggestion.example && (
                  <div className="ai-suggestion-example">"{suggestion.example}"</div>
                )}
              </div>
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Nghĩa tiếng Việt (*)</label>
            <input
              id="new-def-input"
              type="text"
              className="form-input"
              placeholder="Ví dụ: phi thường, lạ thường"
              value={newDef}
              onChange={(e) => {
                setNewDef(e.target.value);
                setSelectedSenseId('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && !e.shiftKey) {
                  e.preventDefault();
                  document.getElementById('new-example-input')?.focus();
                }
              }}
              required
            />
            {senses.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Các nét nghĩa:
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {senses.map((sense) => {
                    const isSelected = selectedSenseId === sense.id;
                    return (
                      <button
                        key={sense.id || sense.definition}
                        type="button"
                        tabIndex={-1}
                        onClick={() => handleSelectSense(sense)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          maxWidth: '100%',
                          padding: '4px 10px',
                          borderRadius: 999,
                          border: isSelected ? '1px solid #6366f1' : '1px solid rgba(255, 255, 255, 0.12)',
                          background: isSelected ? 'rgba(99, 102, 241, 0.18)' : 'rgba(255, 255, 255, 0.04)',
                          color: isSelected ? '#c7d2fe' : 'var(--text-primary)',
                          fontSize: 12,
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        {isSelected && <Check size={12} />}
                        <span>{sense.definition}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">Câu ví dụ tiếng Anh (tùy chọn)</label>
            <input
              id="new-example-input"
              type="text"
              className="form-input"
              placeholder="Ví dụ: She has an extraordinary talent for music."
              value={newExample}
              onChange={(e) => setNewExample(e.target.value)}
            />
          </div>

          {existingExamples.length > 0 && (
            <div
              style={{
                marginTop: -4,
                marginBottom: 12,
                background: 'var(--green-soft)',
                border: '1px solid var(--accent-green)',
                borderRadius: 8,
                padding: '9px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-green)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  Ví dụ có sẵn trong thư viện (kèm phát âm chuẩn 0ms):
                </span>
                <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>Nghe tức thì</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {existingExamples.map((exObj, exIdx) => {
                  const isSelected = newExample.trim() === exObj.en.trim();
                  return (
                    <div
                      key={exIdx}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 6,
                        background: isSelected ? 'rgba(var(--accent-green-rgb, 30, 132, 73), 0.15)' : 'rgba(255, 255, 255, 0.03)',
                        border: isSelected ? '1px solid var(--accent-green)' : '1px solid rgba(255, 255, 255, 0.08)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: isSelected ? '#34d399' : 'var(--text-primary)' }}>
                          {exObj.en}
                        </div>
                        {exObj.vi && (
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                            → {exObj.vi}
                          </div>
                        )}
                        <div style={{ fontSize: 10, color: '#939bb4', marginTop: 2 }}>
                          Nguồn: <span style={{ color: '#a5afff' }}>{exObj.fromSet}</span> ({exObj.fromTerm})
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            playAudio(exObj.en).catch(() => {});
                          }}
                          title="Nghe thử phát âm"
                          style={{
                            background: 'rgba(255, 255, 255, 0.06)',
                            border: '1px solid rgba(255, 255, 255, 0.15)',
                            borderRadius: 6,
                            padding: '4px 7px',
                            color: 'var(--text-primary)',
                            fontSize: 11,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Volume2 size={12} />
                          <span>Nghe</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewExample(exObj.en);
                            const cleanHeadword = newTerm.split('\n')[0].trim();
                            if (cleanHeadword) {
                              setNewTerm(`${cleanHeadword}\n${exObj.en}`);
                            }
                          }}
                          style={{
                            background: isSelected ? 'var(--accent-green)' : 'var(--green-soft)',
                            border: '1px solid var(--accent-green)',
                            borderRadius: 6,
                            padding: '4px 8px',
                            color: isSelected ? '#ffffff' : '#34d399',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          {isSelected ? <Check size={11} /> : <span>+</span>}
                          <span>{isSelected ? 'Đang dùng' : 'Dùng câu này'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleCancelNew}
            >
              Hủy
            </button>
            <button type="submit" className="btn btn-primary">
              Lưu từ mới
            </button>
          </div>
        </form>
      )}

      {/* Cards List */}
      {filteredCards.length === 0 ? (
        <div
          className="terms-empty-state"
          data-testid="terms-empty-search"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            padding: 32,
            borderRadius: 'var(--radius-md)',
            textAlign: 'center',
            color: 'var(--text-secondary)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {searchQuery.trim() ? (
            <>
              <Search size={36} style={{ color: 'var(--text-secondary)', opacity: 0.6 }} />
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                Không tìm thấy từ vựng phù hợp.
              </p>
              <p style={{ margin: 0, fontSize: 13 }}>
                {`Không có kết quả cho "${searchQuery.trim()}". Thử từ khóa khác hoặc xoá bộ lọc đang áp dụng.`}
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ marginTop: 8 }}
                onClick={() => {
                  setSearchQuery('');
                  setFilterStarred(false);
                }}
                title="Xoá tìm kiếm và bộ lọc sao"
              >
                Xoá bộ lọc
              </button>
            </>
          ) : filterStarred ? (
            <>
              <Search size={36} style={{ color: 'var(--text-secondary)', opacity: 0.6 }} />
              <p style={{ margin: 0, fontSize: 14 }}>
                Chưa có từ nào được gắn sao trong học phần này.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ marginTop: 8 }}
                onClick={() => setFilterStarred(false)}
                title="Tắt lọc từ có sao"
              >
                Xoá bộ lọc
              </button>
            </>
          ) : (
            <>
              <Search size={36} style={{ color: 'var(--text-secondary)', opacity: 0.6 }} />
              <p style={{ margin: 0, fontSize: 14 }}>
                Học phần này chưa có từ nào. Nhấn “Thêm từ” để tạo thẻ đầu tiên.
              </p>
            </>
          )}
        </div>
      ) : (
        visibleCards.map((card) => {
          if (editingCardId === card.id) {
            return (
              <div
                key={card.id}
                className="term-card-row"
                style={{
                  flexDirection: 'column',
                  gap: 12,
                  padding: 16,
                  border: '1px solid var(--accent-blue)',
                  background: 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-md)',
                }}
              >
                <form onSubmit={handleSaveEdit} style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                      Chỉnh sửa thẻ từ vựng
                    </span>
                    <button type="button" className="btn btn-ghost" style={{ fontSize: 12, padding: '2px 8px' }} onClick={handleCancelEdit}>
                      Hủy
                    </button>
                  </div>

                  <div className="import-meta-grid" style={{ marginBottom: 0 }}>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Từ tiếng Anh (*)</span>
                        {editPos && (
                          <span className="pos-pill-badge" style={{ fontSize: 11, padding: '1px 6px' }}>
                            <span className="pos-tag">({editPos})</span>
                          </span>
                        )}
                      </label>
                      <input
                        type="text"
                        className="form-input"
                        value={editWord}
                        onChange={(e) => {
                          const val = e.target.value;
                          const parsed = parseCardTerm(val);
                          if (parsed.pos) {
                            setEditWord(parsed.cleanWord);
                            setEditPos(parsed.pos.tag);
                          } else {
                            setEditWord(val);
                          }
                        }}
                        onBlur={async () => {
                          const clean = editWord.trim();
                          if (clean && !editIpa.trim()) {
                            setLoadingEditIpa(true);
                            try {
                              const phoneticsMap = await fetchBatchPhonetics([clean]);
                              if (phoneticsMap && phoneticsMap[clean]) {
                                setEditIpa(phoneticsMap[clean]);
                              }
                            } catch (e) {
                              // non-blocking
                            } finally {
                              setLoadingEditIpa(false);
                            }
                          }
                        }}
                        placeholder="VD: elaborate, abandon, resilient..."
                        required
                        autoFocus
                      />
                    </div>

                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Cách đọc</span>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ fontSize: 11, padding: '0 4px', color: '#7282ff', height: 'auto' }}
                          disabled={loadingEditIpa || !editWord.trim()}
                          onClick={async () => {
                            if (!editWord.trim()) return;
                            setLoadingEditIpa(true);
                            try {
                              const phoneticsMap = await fetchBatchPhonetics([editWord.trim()]);
                              const fetchedIpa = phoneticsMap[editWord.trim()] || '';
                              if (fetchedIpa) setEditIpa(fetchedIpa);
                            } catch (e) {
                              console.error('Lỗi tra IPA:', e);
                            } finally {
                              setLoadingEditIpa(false);
                            }
                          }}
                          title="Tra phiên âm tự động từ từ điển"
                        >
                          <Sparkles size={11} /> {loadingEditIpa ? 'Đang tra...' : 'Tra tự động'}
                        </button>
                      </label>
                      <input
                        type="text"
                        className="form-input"
                        value={editIpa}
                        onChange={(e) => setEditIpa(e.target.value)}
                        placeholder="VD: /ɪˈlæb.ə.reɪt/"
                      />
                    </div>
                  </div>

                  {/* Quick POS Selector Pills */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ marginBottom: 4 }}>
                      Chọn nhanh Loại từ (Part of Speech)
                    </label>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      {POS_OPTIONS.map((p) => {
                        const isSelected = editPos === p.tag;
                        return (
                          <button
                            key={p.tag}
                            type="button"
                            onClick={() => setEditPos(isSelected ? '' : p.tag)}
                            style={{
                              background: isSelected ? 'var(--accent-blue)' : 'var(--bg-card)',
                              color: isSelected ? '#ffffff' : 'var(--text-secondary)',
                              border: `1px solid ${isSelected ? 'var(--accent-blue)' : 'var(--border-subtle)'}`,
                              borderRadius: 6,
                              padding: '3px 8px',
                              fontSize: 11,
                              fontWeight: isSelected ? 700 : 500,
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                            }}
                            title={`Chọn loại từ (${p.tag}) - ${p.label}`}
                          >
                            <strong>({p.tag})</strong> {p.label}
                          </button>
                        );
                      })}
                      {editPos && (
                        <button
                          type="button"
                          onClick={() => setEditPos('')}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#ff725b',
                            fontSize: 11,
                            cursor: 'pointer',
                            padding: '2px 4px',
                            fontWeight: 600,
                          }}
                        >
                          ✕ Bỏ loại từ
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Nghĩa tiếng Việt (*)</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editDef}
                      onChange={(e) => setEditDef(e.target.value)}
                      placeholder="VD: giải thích chi tiết, nói thêm"
                      required
                    />
                  </div>

                  <div className="import-meta-grid" style={{ marginBottom: 0 }}>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label">Câu ví dụ tiếng Anh</label>
                      <input
                        type="text"
                        className="form-input"
                        value={editExample}
                        onChange={(e) => setEditExample(e.target.value)}
                        placeholder="VD: He refused to elaborate on his statement."
                      />
                    </div>
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label">Dịch câu ví dụ tiếng Việt</label>
                      <input
                        type="text"
                        className="form-input"
                        value={editExampleVi}
                        onChange={(e) => setEditExampleVi(e.target.value)}
                        placeholder="VD: Anh ấy từ chối giải thích thêm về phát biểu của mình."
                      />
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      Xem trước: <strong>{editWord || '...'}</strong>{' '}
                      {editPos && <span className="pos-tag" style={{ color: '#7282ff' }}>({editPos})</span>}{' '}
                      {editIpa && <span style={{ color: '#a78bfa' }}>{editIpa}</span>}
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="btn btn-ghost" onClick={handleCancelEdit}>
                        Hủy
                      </button>
                      <button type="submit" className="btn btn-primary" style={{ padding: '6px 16px' }}>
                        Lưu thay đổi
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            );
          }

          const parsed = parseCardTerm(card.term);
          const parsedDef = parseDefinitionContent(card.definition, card.term);
          const resolvedMeaning = resolveCardMeanings(card);
          const displayWord = parsed.cleanWord || card.term;
          const displayPos = parsed.pos || parsedDef.pos || resolvePos(card.pos);
          const displayDef = resolvedMeaning.mainMeaning || parsedDef.cleanDef || card.definition;
          const displayExample = card.example || parsed.exampleText || parsedDef.exampleText;
          const displayExampleVi = card.example_vi || parsedDef.exampleVi;

          const rowIpa = sanitizeDisplayIpa(card.ipa || parsedDef.ipa || '', displayWord);
          const srsSummary = getCardSrsSummary(card);
          return (
            <div key={card.id} className={`term-card-row term-card-read ${searchQuery.trim() ? 'is-searching' : ''}`}>
              {/* Left: Term + POS + IPA + Audio */}
              <div className="term-col-left">
                <div className="term-word-header">
                  <button
                    type="button"
                    className={`btn btn-icon btn-audio ${playingId === card.id ? 'playing' : ''}`}
                    style={{ width: 34, height: 34, flexShrink: 0 }}
                    onClick={(e) => { e.stopPropagation(); handlePlayWord(card.id, displayWord); }}
                    onTouchStart={(e) => e.stopPropagation()}
                    title="Phát âm từ vựng"
                  >
                    <Volume2 size={16} />
                  </button>
                  <div className="term-word-label">
                    <span className="term-word-title" title={displayWord}>{displayWord}</span>
                    {displayPos && (
                      <span className="pos-pill-badge" style={{ padding: '2px 8px', fontSize: 11 }}>
                        <span className="pos-tag">({displayPos.tag})</span>
                        <span className="pos-label-vi">{displayPos.label}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="term-row-meta">
                  {rowIpa ? (
                    <span className="term-ipa-badge">{rowIpa}</span>
                  ) : (
                    <button
                      type="button"
                      className="btn-create-ipa-small"
                      onClick={(e) => handleCreateIpa(card, e)}
                      onTouchStart={(e) => e.stopPropagation()}
                      disabled={loadingIpaId === card.id}
                      title="Tạo cách đọc cho từ này"
                    >
                      <Sparkles size={11} />
                      <span>{loadingIpaId === card.id ? 'Đang tạo...' : '+ Thêm cách đọc'}</span>
                    </button>
                  )}
                  <span className="term-meta-separator" aria-hidden="true">·</span>
                  <span className="term-srs-line">
                    {srsSummary.isNew
                      ? 'Từ mới • Chưa học'
                      : `Stage ${srsSummary.stage}${srsSummary.dueShort ? ` • Ôn tiếp: ${srsSummary.dueShort}` : ''}`}
                  </span>
                </div>

              </div>

            {/* Mid: Definition + Example (Exact 1 instance) */}
            <div className="term-col-mid">
              {card.imageUrl && (
                <img
                  src={card.imageUrl}
                  alt=""
                  className="term-row-thumb"
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
              )}
              <div
                className="term-definition"
                style={resolvedMeaning.isLongMainMeaning ? { fontWeight: 400 } : undefined}
              >
                {displayDef}
                {parsedDef.pos && !parsed.pos && (
                  <span className="pos-pill-badge" style={{ marginLeft: 6, padding: '2px 8px', fontSize: 11 }}>
                    <span className="pos-tag">({parsedDef.pos.tag})</span>
                    <span className="pos-label-vi">{parsedDef.pos.label}</span>
                  </span>
                )}
              </div>
              {resolvedMeaning.showDetailVi && (
                <div
                  className="term-definition-detail"
                  style={{ fontSize: 13, fontWeight: 400, color: 'var(--text-secondary)', marginTop: 2, lineHeight: 1.45 }}
                >
                  {resolvedMeaning.detailVi}
                </div>
              )}
              {displayExample ? (
                <div className="term-example-unit">
                  <div className="term-example-en-row">
                  <span className="term-example-en">"{displayExample}"</span>
                  <button
                    type="button"
                    className="btn-example-audio"
                    onClick={(e) => { e.stopPropagation(); handlePlayWord(card.id, displayExample); }}
                    onTouchStart={(e) => e.stopPropagation()}
                    title="Nghe đọc câu ví dụ"
                  >
                    <Volume2 size={13} />
                  </button>
                  </div>
                  <div className="term-example-vi">
                  {displayExampleVi ? (
                    displayExampleVi
                  ) : (
                    <button
                      type="button"
                      className="btn-translate-example"
                      onClick={(e) => { e.stopPropagation(); handleTranslateRowExample(card, displayExample); }}
                      onTouchStart={(e) => e.stopPropagation()}
                      disabled={translatingCardId === card.id}
                      title="Dịch câu ví dụ sang tiếng Việt"
                    >
                      {translatingCardId === card.id ? (
                        <>
                          <Loader2 size={11} className="spin-icon" />
                          <span>Đang dịch...</span>
                        </>
                      ) : (
                        <>
                          <Languages size={11} />
                          <span>Dịch ví dụ</span>
                        </>
                      )}
                    </button>
                  )}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="term-add-example"
                  onClick={(e) => { e.stopPropagation(); handleStartEdit(card); }}
                  onTouchStart={(e) => e.stopPropagation()}
                  title="Thêm câu ví dụ tiếng Anh cho từ này"
                >
                  <Plus size={11} /> + Thêm câu ví dụ
                </button>
              )}
            </div>

            {/* Right: Actions */}
            <div className="term-col-actions">
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={(e) => { e.stopPropagation(); handleStartEdit(card); }}
                onTouchStart={(e) => e.stopPropagation()}
                title="Chỉnh sửa từ vựng và câu ví dụ"
              >
                <Edit2 size={16} />
              </button>

              <button
                type="button"
                className={`btn btn-icon btn-star ${card.isStarred ? 'starred' : ''}`}
                onClick={(e) => { e.stopPropagation(); onToggleStar(card.id, card.originSetId || card.setId || null); }}
                onTouchStart={(e) => e.stopPropagation()}
                title={card.isStarred ? 'Bỏ sao' : 'Gắn sao từ khó'}
              >
                <Star size={18} fill={card.isStarred ? 'currentColor' : 'none'} />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={(e) => { e.stopPropagation(); handleDeleteCardClick(card); }}
                onTouchStart={(e) => e.stopPropagation()}
                title="Xóa từ"
              >
                <Trash2 size={18} />
              </button>
            </div>
          </div>
        );
      })
      )}

      {filteredCards.length > visibleCount && (
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setVisibleCount((c) => c + INITIAL_VISIBLE)}
          style={{ width: '100%', marginTop: 12 }}
        >
          Hiển thị thêm {Math.min(INITIAL_VISIBLE, filteredCards.length - visibleCount)} từ ({visibleCards.length}/{filteredCards.length})
        </button>
      )}

      {isBatchModalOpen && (
        <BatchFillModal
          isOpen={isBatchModalOpen}
          set={set || { id: 'current', title: 'Học phần hiện tại', cards }}
          onClose={() => setIsBatchModalOpen(false)}
          onSaveSet={(updatedSet) => {
            if (onSaveSet) {
              onSaveSet(updatedSet);
            } else if (onUpdateCard && updatedSet?.cards) {
              updatedSet.cards.forEach((c) => onUpdateCard(c));
            }
          }}
        />
      )}
    </div>
  );
}

export default React.memo(TermsList);
