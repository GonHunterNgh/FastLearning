import React, { useState } from 'react';
import {
  X,
  Sparkles,
  Plus,
  Trash2,
  AlertCircle,
  Loader2,
  BookOpen,
  Check,
  ChevronDown,
  Folder,
  Volume2,
  Zap,
} from 'lucide-react';
import { suggestWord, playAudio, fetchBatchPhonetics } from '../services/api';
import { getAppSettings } from '../services/storage';
import { findExistingExamples } from '../services/exampleMatcher';
import { toast } from '../services/toast';
import { useModalGuards } from '../hooks/useModalGuards';
import TermAutocompleteInput from './TermAutocompleteInput';
import { lookupDictionary, saveCustomWord } from '../services/dictionaryService';
import { lookupWiktionary } from '../services/wiktionaryService.js';

const POS_OPTIONS = [
  { value: 'n', label: 'Danh từ (n)' },
  { value: 'v', label: 'Động từ (v)' },
  { value: 'adj', label: 'Tính từ (adj)' },
  { value: 'adv', label: 'Trạng từ (adv)' },
  { value: 'idiom', label: 'Thành ngữ (idiom)' },
  { value: 'phrase', label: 'Cụm từ (phrase)' },
  { value: 'prep', label: 'Giới từ (prep)' },
  { value: 'other', label: 'Khác' },
];

function createEmptyCard(idx) {
  return {
    id: 'card-' + Date.now() + '-' + idx,
    term: '',
    pos: 'n',
    ipa: '',
    definition: '',
    example: '',
    example_vi: '',
    isLoadingAi: false,
    lastSuggestedTerm: '',
    matchedExamples: [],
    senses: [],
    selectedSenseId: '',
    aiOptions: {
      definitions: [],
      examples: [],
    },
  };
}

export default function CreateSetModal({
  isOpen,
  onClose,
  onSaveSet,
  onOpenSettings,
  folders = [],
  activeFolderId = null,
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || '');

  React.useEffect(() => {
    if (isOpen) {
      setSelectedFolderId(activeFolderId || '');
      setTitle('');
      setDescription('');
      setCards([createEmptyCard(1)]);
      setErrorMsg('');
    }
  }, [isOpen, activeFolderId]);

  const [cards, setCards] = useState([
    createEmptyCard(1),
  ]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  // Ponytail: Auto-expand next empty card slot when current last card has input
  const ensureTrailingEmptyCard = (cardList) => {
    const lastCard = cardList[cardList.length - 1];
    if (lastCard && (lastCard.term.trim() || lastCard.definition.trim())) {
      return [...cardList, createEmptyCard(cardList.length + 1)];
    }
    return cardList;
  };

  // Add new card
  const handleAddCard = () => {
    setCards((prev) => [...prev, createEmptyCard(prev.length + 1)]);
  };

  // Remove card
  const handleRemoveCard = (id) => {
    if (cards.length <= 1) {
      setCards([createEmptyCard(1)]);
      return;
    }
    setErrorMsg('');
    setCards((prev) => {
      const filtered = prev.filter((c) => c.id !== id);
      return filtered.length === 0 ? [createEmptyCard(1)] : filtered;
    });
  };

  // Update specific card field
  const handleUpdateCard = (id, field, value) => {
    setCards((prev) => {
      const updated = prev.map((c) => {
        if (c.id !== id) return c;
        const newCard = { ...c, [field]: value };
        if (field === 'definition') {
          newCard.selectedSenseId = '';
        } else if (field === 'term') {
          newCard.matchedExamples = findExistingExamples(value, null, newCard.pos);
        } else if (field === 'pos') {
          newCard.matchedExamples = findExistingExamples(newCard.term, null, value);
        }
        return newCard;
      });
      return ensureTrailingEmptyCard(updated);
    });
  };

  // AI Suggestion Handler
  const handleAiSuggest = async (id, force = false) => {
    const card = cards.find((c) => c.id === id);
    if (!card) return;
    const term = card.term.trim();
    if (!term) return;

    // Avoid duplicate trigger if term didn't change and not forced
    if (!force && card.lastSuggestedTerm.toLowerCase() === term.toLowerCase()) {
      return;
    }

    // Set loading state for this card
    setCards((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, isLoadingAi: true, lastSuggestedTerm: term } : c
      )
    );
    setErrorMsg('');

    try {
      const suggestion = await suggestWord(term);
      if (!suggestion) {
        throw new Error('Không nhận được phản hồi từ AI.');
      }

      setCards((prev) => {
        const updated = prev.map((c) => {
          if (c.id !== id) return c;

          const newPos = suggestion.pos || c.pos || 'n';
          const newIpa = suggestion.ipa || c.ipa || '';
          // If current definition is empty or force mode, fill primary definition
          const newDef = (!c.definition.trim() || force) ? (suggestion.definition || '') : c.definition;
          // If current example is empty or force mode, fill primary example
          const newEx = (!c.example.trim() || force) ? (suggestion.example || '') : c.example;
          const newExVi = (!c.example_vi.trim() || force) ? (suggestion.example_vi || '') : c.example_vi;
          const matchedExs = findExistingExamples(term, null, newPos);

          return {
            ...c,
            pos: newPos,
            ipa: newIpa,
            definition: newDef,
            example: newEx,
            example_vi: newExVi,
            isLoadingAi: false,
            matchedExamples: matchedExs.length > 0 ? matchedExs : (c.matchedExamples || []),
            aiOptions: {
              definitions: suggestion.definitions || (suggestion.definition ? [suggestion.definition] : []),
              examples: suggestion.examples || (suggestion.example ? [{ en: suggestion.example, vi: suggestion.example_vi || '' }] : []),
            },
          };
        });
        return ensureTrailingEmptyCard(updated);
      });
    } catch (err) {
      toast('Không lấy được gợi ý AI. Kiểm tra kết nối mạng hoặc mã API trong Cài đặt.', { type: 'error', key: 'ai-suggest' });
      setCards((prev) =>
        prev.map((c) => (c.id === id ? { ...c, isLoadingAi: false } : c))
      );
    }
  };

  // Auto-fill IPA & dictionary lookup onBlur or word select (0 AI tokens, offline / free API)
  const handleCardTermBlurOrSelect = async (cardId, wordToLookup) => {
    const card = cards.find((c) => c.id === cardId);
    if (!card) return;
    const raw = (wordToLookup || card.term || '').trim();
    if (!raw) return;
    const cleanWord = raw.split('\n')[0].replace(/\([^)]*\)/g, '').trim().toLowerCase();
    if (!cleanWord) return;

    // 1. Auto-fill IPA if empty
    if (!card.ipa.trim()) {
      try {
        const pMap = await fetchBatchPhonetics([cleanWord]);
        if (pMap && pMap[cleanWord]) {
          handleUpdateCard(cardId, 'ipa', pMap[cleanWord]);
        }
      } catch (err) {
        // Ignore offline error
      }
    }

    // 2. Free dictionary lookup (Cambridge/Wiktionary via free dictionary API)
    try {
      const dictData = await lookupDictionary(cleanWord);
      if (dictData) {
        if (!card.ipa.trim() && dictData.phonetic) {
          handleUpdateCard(cardId, 'ipa', dictData.phonetic);
        }
        if (!card.example.trim() && dictData.primaryExample) {
          handleUpdateCard(cardId, 'example', dictData.primaryExample);
        }
      }
    } catch (err) {
      // Ignore
    }

    try {
      const wData = await lookupWiktionary(cleanWord);
      if (wData) {
        const primary = wData.primarySense;
        const senses = Array.isArray(wData.senses) ? wData.senses : [];
        setCards((prev) => {
          const updated = prev.map((c) => {
            if (c.id !== cardId) return c;
            const isDefEmpty = !c.definition.trim();
            const next = {
              ...c,
              senses,
              selectedSenseId: isDefEmpty ? (primary?.id || '') : '',
              aiOptions: {
                definitions: wData.definitions?.length
                  ? wData.definitions
                  : senses.map((sense) => sense.definition).filter(Boolean),
                examples: wData.examples?.length
                  ? wData.examples
                  : senses
                      .filter((sense) => sense.example)
                      .map((sense) => ({ en: sense.example, vi: sense.example_vi || '' })),
              },
            };
            if (!c.ipa.trim() && wData.ipa) {
              next.ipa = wData.ipa;
            }
            if (isDefEmpty && primary) {
              next.definition = primary.definition || '';
              next.example = primary.example || '';
              next.example_vi = primary.example_vi || '';
              if (primary.pos) next.pos = primary.pos;
            }
            next.matchedExamples = findExistingExamples(next.term, null, next.pos);
            return next;
          });
          return ensureTrailingEmptyCard(updated);
        });
      }
    } catch (err) {
      setCards((prev) =>
        prev.map((c) =>
          c.id === cardId ? { ...c, senses: [], selectedSenseId: '' } : c
        )
      );
    }
  };

  const handleSelectSense = (cardId, sense) => {
    if (!sense) return;
    setCards((prev) => {
      const updated = prev.map((c) => {
        if (c.id !== cardId) return c;
        const next = {
          ...c,
          definition: sense.definition || '',
          example: sense.example || '',
          example_vi: sense.example_vi || '',
          selectedSenseId: sense.id || '',
        };
        if (sense.pos) next.pos = sense.pos;
        next.matchedExamples = findExistingExamples(next.term, null, next.pos);
        return next;
      });
      return ensureTrailingEmptyCard(updated);
    });
  };

  // Submit and create set
  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!title.trim()) {
      setErrorMsg('Vui lòng nhập tên học phần.');
      return;
    }

    const validCards = cards.filter(
      (c) => c.term.trim() && c.definition.trim()
    );

    if (validCards.length === 0) {
      setErrorMsg('Vui lòng nhập ít nhất một từ có đầy đủ Từ và Nghĩa.');
      return;
    }

    setIsSubmitting(true);

    try {
      // Save custom words for future autocomplete suggestions
      validCards.forEach((c) => {
        const clean = c.term.split('\n')[0].replace(/\([^)]*\)/g, '').trim();
        if (clean) saveCustomWord(clean);
      });

      const newSet = {
        id: 'set-' + Date.now(),
        title: title.trim(),
        description: description.trim(),
        createdAt: new Date().toISOString(),
        cards: validCards.map((c, idx) => ({
          id: 'c-' + Date.now() + '-' + idx,
          term: c.term.trim(),
          pos: c.pos.trim(),
          ipa: c.ipa.trim(),
          definition: c.definition.trim(),
          example: c.example.trim(),
          example_vi: c.example_vi.trim(),
          isStarred: false,
        })),
      };

      onSaveSet(newSet, selectedFolderId || null);
      onClose();
    } catch (err) {
      console.error('Save set error:', err);
      setErrorMsg('Đã có lỗi xảy ra khi tạo học phần: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-dialog create-set-modal-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 8,
                background: 'linear-gradient(135deg, #4255ff, #7282ff)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
              }}
            >
              <BookOpen size={20} />
            </div>
            <div>
              <h2 className="modal-title" style={{ margin: 0 }}>
                Tạo học phần mới
              </h2>
              <p style={{ margin: '2px 0 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                Nhập từ tiếng Anh, AI sẽ tự động gợi ý cách đọc, loại từ, nghĩa và câu ví dụ
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div
          className="modal-body create-set-modal-body"
        >
          {errorMsg && (
            <div
              style={{
                padding: '10px 14px',
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: 8,
                color: '#ef4444',
                fontSize: 13,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Set Title, Description & Folder */}
          <div className="create-set-header-grid">
            <div>
              <label
                style={{
                  display: 'block',
                  fontSize: 12,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                Tiêu đề học phần <span style={{ color: '#ef4444' }}>*</span>
              </label>
              <input
                type="text"
                className="input-field"
                placeholder='Ví dụ: "IELTS Core Vocabulary", "Oxford 3000"'
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 6,
                  color: 'var(--text-primary)',
                  fontSize: 14,
                  fontWeight: 600,
                }}
              />
            </div>
            <div>
              <label
                style={{
                  display: 'block',
                  fontSize: 12,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                Mô tả (tùy chọn)
              </label>
              <input
                type="text"
                className="input-field"
                placeholder="Ví dụ: Bộ từ vựng chủ đề Kinh tế..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 6,
                  color: 'var(--text-primary)',
                  fontSize: 14,
                }}
              />
            </div>
            <div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                <Folder size={14} style={{ color: '#4255ff' }} />
                <span>Thư mục (Tùy chọn)</span>
              </label>
              <select
                className="input-field"
                value={selectedFolderId}
                onChange={(e) => setSelectedFolderId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 6,
                  color: 'var(--text-primary)',
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                <option value="">Không chọn thư mục (Tất cả)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    📁 {f.name} ({f.setIds ? f.setIds.length : 0} học phần)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Cards List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                }}
              >
                Danh sách thẻ ({cards.length})
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Mẹo: Nhập từ rồi bấm <kbd style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: 4 }}>Enter</kbd> hoặc rời ô để tự động tra phiên âm, nghĩa tiếng Việt và câu ví dụ từ điển miễn phí
              </span>
            </div>

            {cards.map((card, index) => {
              const hasDefOptions = card.aiOptions?.definitions?.length > 1;
              const hasExOptions = card.aiOptions?.examples?.length > 1;

              return (
                <div
                  key={card.id}
                  className="create-card-item"
                  style={{
                    background: 'var(--bg-primary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                    position: 'relative',
                    transition: 'border-color 0.2s ease',
                  }}
                >
                  {/* Card Index & Action Bar */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
                      paddingBottom: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      Thẻ #{index + 1}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {/* Delete Card Button */}
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => handleRemoveCard(card.id)}
                        title="Xóa thẻ này"
                        style={{ padding: 4, color: '#939bb4' }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  {/* Top Grid: Term + POS + IPA */}
                  <div className="create-set-card-top-grid">
                    {/* Term */}
                    <div>
                      <label
                        style={{
                          display: 'block',
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-secondary)',
                          marginBottom: 4,
                          textTransform: 'uppercase',
                        }}
                      >
                        Từ tiếng Anh <span style={{ color: '#ef4444' }}>*</span>
                      </label>
                      <TermAutocompleteInput
                        value={card.term}
                        onChange={(val) => handleUpdateCard(card.id, 'term', val)}
                        onSelectWord={(word) => {
                          handleUpdateCard(card.id, 'term', word);
                          handleCardTermBlurOrSelect(card.id, word);
                        }}
                        onBlur={() => handleCardTermBlurOrSelect(card.id, card.term)}
                        onEnter={() => handleCardTermBlurOrSelect(card.id, card.term)}
                        placeholder="Ví dụ: resilient, accommodate..."
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          borderRadius: 6,
                          color: 'var(--text-primary)',
                          fontSize: 14,
                          fontWeight: 600,
                        }}
                      />
                    </div>

                    {/* POS */}
                    <div>
                      <label
                        style={{
                          display: 'block',
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-secondary)',
                          marginBottom: 4,
                          textTransform: 'uppercase',
                        }}
                      >
                        Loại từ (POS)
                      </label>
                      <select
                        value={card.pos}
                        onChange={(e) => handleUpdateCard(card.id, 'pos', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          borderRadius: 6,
                          color: 'var(--text-primary)',
                          fontSize: 13,
                        }}
                      >
                        {POS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* IPA */}
                    <div>
                      <label
                        style={{
                          display: 'block',
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-secondary)',
                          marginBottom: 4,
                          textTransform: 'uppercase',
                        }}
                      >
                        Cách đọc (tùy chọn)
                      </label>
                      <input
                        type="text"
                        placeholder="/rɪˈzɪliənt/"
                        value={card.ipa}
                        onChange={(e) => handleUpdateCard(card.id, 'ipa', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          borderRadius: 6,
                          color: '#939bb4',
                          fontSize: 13,
                          fontFamily: 'monospace',
                        }}
                      />
                    </div>
                  </div>

                  {/* Definition Input */}
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: 11,
                        fontWeight: 700,
                        color: 'var(--text-secondary)',
                        marginBottom: 4,
                        textTransform: 'uppercase',
                      }}
                    >
                      Nghĩa tiếng Việt <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="Ví dụ: kiên cường, có khả năng phục hồi nhanh..."
                      value={card.definition}
                      onChange={(e) => handleUpdateCard(card.id, 'definition', e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        background: 'var(--bg-secondary)',
                        border: '1px solid var(--border-color)',
                        borderRadius: 6,
                        color: 'var(--text-primary)',
                        fontSize: 14,
                      }}
                    />

                    {/* Sense pills: Wiktionary senses take priority over AI definition chips */}
                    {Array.isArray(card.senses) && card.senses.length > 0 ? (
                      <div
                        style={{
                          marginTop: 6,
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                          Các nét nghĩa:
                        </span>
                        {card.senses.map((sense) => {
                          const isSelected = card.selectedSenseId
                            ? card.selectedSenseId === sense.id
                            : card.definition.trim() === (sense.definition || '').trim();
                          return (
                            <button
                              key={sense.id}
                              type="button"
                              onClick={() => handleSelectSense(card.id, sense)}
                              title="Nhấp để áp dụng nét nghĩa và câu ví dụ này"
                              style={{
                                border: isSelected
                                  ? '1px solid #4255ff'
                                  : '1px solid rgba(255, 255, 255, 0.12)',
                                background: isSelected
                                  ? 'rgba(66, 85, 255, 0.2)'
                                  : 'rgba(255, 255, 255, 0.04)',
                                color: isSelected ? '#a5afff' : 'var(--text-primary)',
                                borderRadius: 14,
                                padding: '3px 9px',
                                fontSize: 12,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                                transition: 'all 0.15s ease',
                              }}
                            >
                              {isSelected ? <Check size={11} /> : <span>+</span>}
                              <span>{sense.definition}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : hasDefOptions ? (
                      <div
                        style={{
                          marginTop: 6,
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Sparkles size={11} color="#7282ff" /> Các nghĩa khác:
                        </span>
                        {card.aiOptions.definitions.map((def, defIdx) => {
                          const isSelected = card.definition.trim() === def.trim();
                          return (
                            <button
                              key={defIdx}
                              type="button"
                              onClick={() => handleUpdateCard(card.id, 'definition', def)}
                              title="Nhấp để áp dụng nghĩa này"
                              style={{
                                border: isSelected
                                  ? '1px solid #4255ff'
                                  : '1px solid rgba(255, 255, 255, 0.12)',
                                background: isSelected
                                  ? 'rgba(66, 85, 255, 0.2)'
                                  : 'rgba(255, 255, 255, 0.04)',
                                color: isSelected ? '#a5afff' : 'var(--text-primary)',
                                borderRadius: 14,
                                padding: '3px 9px',
                                fontSize: 12,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                                transition: 'all 0.15s ease',
                              }}
                            >
                              {isSelected ? <Check size={11} /> : <span>+</span>}
                              <span>{def}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  {/* Example & Translation Grid */}
                  <div className="create-set-card-bottom-grid">
                    {/* Example EN */}
                    <div>
                      <label
                        style={{
                          display: 'block',
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-secondary)',
                          marginBottom: 4,
                          textTransform: 'uppercase',
                        }}
                      >
                        Câu ví dụ (Tiếng Anh)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="She showed a resilient spirit in the face of adversity."
                        value={card.example}
                        onChange={(e) => handleUpdateCard(card.id, 'example', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          borderRadius: 6,
                          color: 'var(--text-primary)',
                          fontSize: 13,
                          resize: 'vertical',
                        }}
                      />
                    </div>

                    {/* Example VI */}
                    <div>
                      <label
                        style={{
                          display: 'block',
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-secondary)',
                          marginBottom: 4,
                          textTransform: 'uppercase',
                        }}
                      >
                        Dịch câu ví dụ (Tiếng Việt)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Cô ấy đã thể hiện một tinh thần kiên cường khi đối mặt với nghịch cảnh."
                        value={card.example_vi}
                        onChange={(e) => handleUpdateCard(card.id, 'example_vi', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          background: 'var(--bg-secondary)',
                          border: '1px solid var(--border-color)',
                          borderRadius: 6,
                          color: 'var(--text-primary)',
                          fontSize: 13,
                          resize: 'vertical',
                        }}
                      />
                    </div>
                  </div>

                  {/* Pre-Existing Examples from Library (Cached Audio / 0ms) */}
                  {card.matchedExamples && card.matchedExamples.length > 0 && (
                    <div
                      style={{
                        background: 'rgba(16, 185, 129, 0.05)',
                        border: '1px solid rgba(16, 185, 129, 0.3)',
                        borderRadius: 8,
                        padding: '9px 12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#10b981', display: 'flex', alignItems: 'center', gap: 5 }}>
                          <Zap size={13} color="#10b981" /> ⚡ Gợi ý ví dụ có sẵn giọng đọc chuẩn:
                        </span>
                        <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>Tiết kiệm quota Azure</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {card.matchedExamples.map((exObj, exIdx) => {
                          const isSelected = card.example.trim() === exObj.en.trim();
                          return (
                            <div
                              key={exIdx}
                              style={{
                                padding: '7px 10px',
                                borderRadius: 6,
                                background: isSelected ? 'rgba(16, 185, 129, 0.15)' : 'rgba(255, 255, 255, 0.03)',
                                border: isSelected ? '1px solid #10b981' : '1px solid rgba(255, 255, 255, 0.08)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                              }}
                            >
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 600, color: isSelected ? '#34d399' : 'var(--text-primary)' }}>
                                  {exObj.en}
                                </div>
                                {exObj.vi && (
                                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                                    → {exObj.vi}
                                  </div>
                                )}
                                <div style={{ fontSize: 10, color: '#939bb4', marginTop: 3 }}>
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
                                    padding: '5px 8px',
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
                                    handleUpdateCard(card.id, 'example', exObj.en);
                                    if (exObj.vi) handleUpdateCard(card.id, 'example_vi', exObj.vi);
                                  }}
                                  style={{
                                    background: isSelected ? '#10b981' : 'rgba(16, 185, 129, 0.2)',
                                    border: '1px solid #10b981',
                                    borderRadius: 6,
                                    padding: '5px 9px',
                                    color: isSelected ? '#ffffff' : '#34d399',
                                    fontSize: 11,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 4,
                                  }}
                                >
                                  {isSelected ? <Check size={12} /> : <span>+</span>}
                                  <span>{isSelected ? 'Đang dùng' : 'Dùng câu này'}</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* AI Alternative Examples Options */}
                  {hasExOptions && (
                    <div
                      style={{
                        background: 'rgba(255, 255, 255, 0.02)',
                        border: '1px dashed rgba(66, 85, 255, 0.25)',
                        borderRadius: 8,
                        padding: '8px 12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: '#7282ff',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <Sparkles size={11} /> Tùy chọn câu ví dụ khác từ AI (nhấp để chọn):
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {card.aiOptions.examples.map((exObj, exIdx) => {
                          const isSelected = card.example.trim() === exObj.en.trim();
                          return (
                            <div
                              key={exIdx}
                              onClick={() => {
                                handleUpdateCard(card.id, 'example', exObj.en);
                                handleUpdateCard(card.id, 'example_vi', exObj.vi || '');
                              }}
                              title="Nhấp để thay đổi sang câu ví dụ này"
                              style={{
                                padding: '6px 10px',
                                borderRadius: 6,
                                background: isSelected
                                  ? 'rgba(66, 85, 255, 0.15)'
                                  : 'rgba(255, 255, 255, 0.03)',
                                border: isSelected
                                  ? '1px solid #4255ff'
                                  : '1px solid transparent',
                                cursor: 'pointer',
                                fontSize: 12,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 2,
                                transition: 'all 0.15s ease',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: isSelected ? '#ffffff' : 'var(--text-primary)' }}>
                                {isSelected ? <Check size={12} color="#4255ff" /> : <span style={{ color: 'var(--text-secondary)' }}>•</span>}
                                <span style={{ fontWeight: 500 }}>{exObj.en}</span>
                              </div>
                              {exObj.vi && (
                                <div style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 18 }}>
                                  → {exObj.vi}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Add Card Button */}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleAddCard}
              style={{
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                fontWeight: 600,
                borderStyle: 'dashed',
                background: 'rgba(255, 255, 255, 0.02)',
              }}
            >
              <Plus size={18} />
              <span>Thêm thẻ mới</span>
            </button>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          className="modal-footer"
          style={{
            padding: '16px 24px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSubmit}
            disabled={isSubmitting}
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Đang lưu...</span>
              </>
            ) : (
              <>
                <Check size={16} />
                <span>Tạo học phần</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
