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
  FileText,
} from 'lucide-react';
import { suggestWord, playAudio, fetchBatchPhonetics, generateSenseExamples } from '../services/api';
import { getAppSettings } from '../services/storage';
import { findExistingExamples } from '../services/exampleMatcher';
import { toast } from '../services/toast';
import { useModalGuards } from '../hooks/useModalGuards';
import TermAutocompleteInput from './TermAutocompleteInput';
import { saveCustomWord } from '../services/dictionaryService';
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

export const DRAFT_STORAGE_KEY = 'quizfast_create_set_draft_v1';

export function getSavedDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data) return null;
    const hasTitle = Boolean(data.title && data.title.trim());
    const hasCards = Array.isArray(data.cards) && data.cards.some(
      (c) => (c.term && c.term.trim()) || (c.definition && c.definition.trim())
    );
    if (hasTitle || hasCards) {
      return data;
    }
    return null;
  } catch (e) {
    return null;
  }
}

export default function CreateSetModal({
  isOpen,
  onClose,
  onSaveSet,
  onOpenSettings,
  folders = [],
  sets = [],
  activeFolderId = null,
  onCreateFolder,
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || folders[0]?.id || '');
  const [newFolderName, setNewFolderName] = useState('');
  const [cards, setCards] = useState([createEmptyCard(1)]);
  const [showDraftRecovery, setShowDraftRecovery] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [titleError, setTitleError] = useState(false);
  const [errorCardId, setErrorCardId] = useState(null);

  React.useEffect(() => {
    if (isOpen) {
      setSelectedFolderId(activeFolderId || folders[0]?.id || '');
      setNewFolderName('');
      setErrorMsg('');
      setTitleError(false);
      setErrorCardId(null);

      const savedDraft = getSavedDraft();
      if (savedDraft) {
        setDraftPrompt(savedDraft);
        setShowDraftRecovery(true);
      } else {
        setDraftPrompt(null);
        setShowDraftRecovery(false);
        setTitle('');
        setDescription('');
        setCards([createEmptyCard(1)]);
      }
    }
  }, [isOpen, activeFolderId, folders]);

  React.useEffect(() => {
    if (isOpen && !selectedFolderId && folders.length > 0) {
      setSelectedFolderId(activeFolderId || folders[0]?.id || '');
    }
  }, [isOpen, folders, activeFolderId, selectedFolderId]);

  const handleResumeDraft = () => {
    if (!draftPrompt) return;
    setTitle(draftPrompt.title || '');
    setDescription(draftPrompt.description || '');
    if (draftPrompt.selectedFolderId) {
      setSelectedFolderId(draftPrompt.selectedFolderId);
    }
    if (Array.isArray(draftPrompt.cards) && draftPrompt.cards.length > 0) {
      const restored = draftPrompt.cards.map((c, i) => ({
        ...createEmptyCard(i + 1),
        ...c,
        id: c.id || ('card-' + Date.now() + '-' + i),
      }));
      setCards(ensureTrailingEmptyCard(restored));
    }
    setShowDraftRecovery(false);
    toast('Đã khôi phục bộ từ đang soạn thảo dở', { type: 'success', key: 'draft-resumed' });
  };

  const handleDiscardDraft = () => {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch (e) {}
    setShowDraftRecovery(false);
    setDraftPrompt(null);
    setTitle('');
    setDescription('');
    setCards([createEmptyCard(1)]);
    toast('Đã xóa bản nháp cũ', { type: 'info', key: 'draft-discarded' });
  };

  // Auto-save draft when editing
  React.useEffect(() => {
    if (!isOpen || showDraftRecovery) return;

    const hasTitle = Boolean(title && title.trim());
    const validCards = cards.filter(
      (c) => (c.term && c.term.trim()) || (c.definition && c.definition.trim())
    );

    if (!hasTitle && validCards.length === 0) {
      try {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch (e) {}
      return;
    }

    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            title,
            description,
            selectedFolderId,
            cards: cards
              .filter((c, idx) => (c.term && c.term.trim()) || (c.definition && c.definition.trim()) || idx === cards.length - 1)
              .map((c) => ({
                id: c.id,
                term: c.term || '',
                pos: c.pos || 'n',
                ipa: c.ipa || '',
                definition: c.definition || '',
                example: c.example || '',
                example_vi: c.example_vi || '',
              })),
            updatedAt: Date.now(),
          })
        );
      } catch (e) {}
    }, 300);
    return () => clearTimeout(timer);
  }, [title, description, selectedFolderId, cards, isOpen, showDraftRecovery]);

  useModalGuards(isOpen, onClose);

  // Đếm live: chỉ tính bộ từ còn tồn tại, tránh hiện số ảo từ setIds gãy
  const liveSetIds = React.useMemo(() => new Set((sets || []).map((s) => s.id)), [sets]);

  if (!isOpen) return null;

  // Ponytail: Auto-expand next empty card slot when current last card has input
  const ensureTrailingEmptyCard = (cardList) => {
    const lastCard = cardList[cardList.length - 1];
    if (lastCard && (lastCard.term.trim() || lastCard.definition.trim())) {
      return [...cardList, createEmptyCard(cardList.length + 1)];
    }
    return cardList;
  };

  // Quick create folder when folders is empty
  const handleQuickCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setErrorMsg('Vui lòng nhập tên thư mục mới.');
      return;
    }
    if (typeof onCreateFolder === 'function') {
      const res = onCreateFolder(trimmed);
      if (res && res.id) {
        setSelectedFolderId(res.id);
        setNewFolderName('');
        setErrorMsg('');
      } else {
        setErrorMsg('Không tạo được thư mục mới. Vui lòng thử lại.');
      }
    } else {
      // TUYỆT ĐỐI không tự bịa id thư mục: id ma không tồn tại trong dữ liệu
      // sẽ khiến bộ mới "lưu vào thư mục ma" và màn hình học hiện bộ trống.
      setErrorMsg('Chức năng tạo thư mục chưa sẵn sàng trong form này. Hãy đóng form, tạo thư mục từ Thư viện rồi mở lại.');
    }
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
    if (errorCardId === id) setErrorCardId(null);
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

    // Chạy song song IPA + Wiktionary
    const [pMap, wData] = await Promise.all([
      !card.ipa.trim() ? fetchBatchPhonetics([cleanWord]).catch(() => null) : Promise.resolve(null),
      lookupWiktionary(cleanWord).catch(() => null),
    ]);

    let finalWData = wData;
    if (!finalWData || !finalWData.definitions || finalWData.definitions.length === 0) {
      // Fallback AI nếu từ chưa có trên từ điển Wiktionary
      try {
        const aiRes = await suggestWord(cleanWord);
        if (aiRes) {
          finalWData = {
            ipa: aiRes.ipa || '',
            senses: (aiRes.definitions || [aiRes.definition]).filter(Boolean).map((d, i) => ({
              id: 'ai-sense-' + i,
              pos: aiRes.pos || 'n',
              definition: d,
              example: aiRes.example || '',
              example_vi: aiRes.example_vi || '',
            })),
            primarySense: {
              id: 'ai-sense-0',
              pos: aiRes.pos || 'n',
              definition: aiRes.definition || '',
              example: aiRes.example || '',
              example_vi: aiRes.example_vi || '',
            },
            definitions: aiRes.definitions || [aiRes.definition],
            examples: aiRes.examples || (aiRes.example ? [{ en: aiRes.example, vi: aiRes.example_vi || '' }] : []),
          };
        }
      } catch (e) {
        // bỏ qua lỗi fallback AI
      }
    }

    try {
      const phoneticsIpa = pMap && pMap[cleanWord] ? pMap[cleanWord] : '';
      if (finalWData) {
        const primary = finalWData.primarySense;
        const senses = Array.isArray(finalWData.senses) ? finalWData.senses : [];
        setCards((prev) => {
          const updated = prev.map((c) => {
            if (c.id !== cardId) return c;
            const isDefEmpty = !c.definition.trim();
            const matchedExs = findExistingExamples(cleanWord, null, primary?.pos || c.pos);
            const fallbackEx = matchedExs[0] || null;

            const next = {
              ...c,
              senses,
              selectedSenseId: isDefEmpty ? (primary?.id || '') : '',
              aiOptions: {
                definitions: finalWData.definitions?.length
                  ? finalWData.definitions
                  : senses.map((sense) => sense.definition).filter(Boolean),
                examples: finalWData.examples?.length
                  ? finalWData.examples
                  : senses
                      .filter((sense) => sense.example)
                      .map((sense) => ({ en: sense.example, vi: sense.example_vi || '' })),
              },
            };
            if (!c.ipa.trim()) {
              next.ipa = phoneticsIpa || finalWData.ipa || '';
            }
            if (isDefEmpty && primary) {
              next.definition = primary.definition || '';
              next.example = primary.example || (fallbackEx ? fallbackEx.en : '');
              next.example_vi = primary.example_vi || (fallbackEx ? (fallbackEx.vi || '') : '');
              if (primary.pos) next.pos = primary.pos;
            }
            next.matchedExamples = matchedExs.length > 0 ? matchedExs : (c.matchedExamples || []);
            return next;
          });
          return ensureTrailingEmptyCard(updated);
        });

        // Nếu các nét nghĩa chưa có câu ví dụ, gọi Groq xử lý tự động tạo câu ví dụ dựa trên các nét nghĩa
        if (senses.length > 0 && senses.some((s) => !s.example || !s.example.trim())) {
          generateSenseExamples(cleanWord, senses)
            .then((genList) => {
              if (!genList || genList.length === 0) return;
              const exMap = new Map(genList.map((g) => [g.id, g]));

              setCards((prev) => {
                const updated = prev.map((c) => {
                  if (c.id !== cardId) return c;
                  const updatedSenses = c.senses.map((s) => {
                    const found = exMap.get(s.id);
                    if (found && (!s.example || !s.example.trim())) {
                      return { ...s, example: found.en, example_vi: found.vi };
                    }
                    return s;
                  });

                  const activeSense =
                    updatedSenses.find((s) => s.id === c.selectedSenseId) || updatedSenses[0];

                  const next = {
                    ...c,
                    senses: updatedSenses,
                    aiOptions: {
                      ...c.aiOptions,
                      examples: genList.map((g) => ({ en: g.en, vi: g.vi })),
                    },
                  };

                  // Nếu câu ví dụ hiện tại chưa có, tự động áp dụng ví dụ của nét nghĩa đang chọn
                  if (!c.example.trim() && activeSense && activeSense.example) {
                    next.example = activeSense.example;
                    next.example_vi = activeSense.example_vi || '';
                  }

                  return next;
                });
                return ensureTrailingEmptyCard(updated);
              });
            })
            .catch(() => {});
        }
      } else if (phoneticsIpa) {
        handleUpdateCard(cardId, 'ipa', phoneticsIpa);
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
          example: sense.example || c.example || '',
          example_vi: sense.example_vi || c.example_vi || '',
          selectedSenseId: sense.id || '',
        };
        if (sense.pos) next.pos = sense.pos;
        next.matchedExamples = findExistingExamples(next.term, null, next.pos);
        return next;
      });
      return ensureTrailingEmptyCard(updated);
    });

    // Tự động cuộn và tạo hiệu ứng trỏ đến đúng ô câu ví dụ tương ứng
    setTimeout(() => {
      const exEl = document.getElementById(`example-input-${cardId}`);
      if (exEl) {
        exEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        exEl.classList.add('highlight-pulse');
        setTimeout(() => {
          exEl.classList.remove('highlight-pulse');
        }, 1000);
      }
    }, 60);
  };

  // Submit and create set
  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    setTitleError(false);
    setErrorCardId(null);

    if (!title.trim()) {
      setErrorMsg('Vui lòng nhập tên học phần.');
      setTitleError(true);
      document.getElementById('create-set-title-input')?.focus();
      return;
    }

    if (!selectedFolderId) {
      setErrorMsg('Vui lòng chọn hoặc tạo một thư mục để lưu học phần này.');
      return;
    }

    const validCards = cards.filter(
      (c) => c.term.trim() && c.definition.trim()
    );

    if (validCards.length === 0) {
      setErrorMsg('Vui lòng nhập ít nhất một từ có đầy đủ Từ và Nghĩa.');
      const firstIncomplete = cards.find((c) => !c.term.trim() || !c.definition.trim());
      if (firstIncomplete) {
        setErrorCardId(firstIncomplete.id);
        document.getElementById(`term-input-${firstIncomplete.id}`)?.focus();
      }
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
      toast(`Đã lưu học phần "${newSet.title}" thành công!`, { type: 'success', key: 'save_set_success' });
      try {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch (e) {}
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
          {showDraftRecovery && draftPrompt && (
            <div className="create-set-draft-banner">
              <div className="draft-banner-content">
                <div className="draft-banner-icon-box">
                  <FileText size={18} />
                </div>
                <div className="draft-banner-text-box">
                  <div className="draft-banner-title">
                    Bạn có muốn tiếp tục bộ từ còn dở không?
                  </div>
                  <div className="draft-banner-desc">
                    Phát hiện bản nháp chưa lưu: <strong>{draftPrompt.title || '(Chưa đặt tên)'}</strong> ({
                      (draftPrompt.cards || []).filter((c) => (c.term && c.term.trim()) || (c.definition && c.definition.trim())).length
                    } thẻ có nội dung).
                  </div>
                </div>
              </div>
              <div className="draft-banner-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleDiscardDraft}
                >
                  Xóa bản nháp cũ
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleResumeDraft}
                >
                  Tiếp tục nhập
                </button>
              </div>
            </div>
          )}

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
                id="create-set-title-input"
                className="input-field"
                placeholder='Ví dụ: "IELTS Core Vocabulary", "Từ vựng Giao tiếp hàng ngày"'
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (titleError) setTitleError(false);
                }}
                autoFocus
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: 'var(--bg-secondary)',
                  border: titleError ? '1px solid #ef4444' : '1px solid var(--border-color)',
                  boxShadow: titleError ? '0 0 0 1px #ef4444' : 'none',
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
                <span>Thư mục lưu trữ <span style={{ color: '#ef4444' }}>*</span></span>
              </label>
              {folders.length === 0 ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Nhập tên thư mục mới..."
                    value={newFolderName}
                    onChange={(e) => {
                      setNewFolderName(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleQuickCreateFolder();
                      }
                    }}
                    style={{
                      flex: 1,
                      padding: '10px 12px',
                      background: 'var(--bg-secondary)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 6,
                      color: 'var(--text-primary)',
                      fontSize: 14,
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleQuickCreateFolder}
                    style={{ whiteSpace: 'nowrap', fontSize: 13, padding: '0 12px' }}
                  >
                    Tạo thư mục
                  </button>
                </div>
              ) : (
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
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      📁 {f.name} ({(f.setIds || []).filter((id) => liveSetIds.has(id)).length} học phần)
                    </option>
                  ))}
                </select>
              )}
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
                Danh sách thẻ ({cards.filter((c) => (c.term?.trim() || c.definition?.trim())).length})
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Mẹo: Nhập từ rồi bấm <kbd style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: 4 }}>Enter</kbd> hoặc rời ô để tự động tra phiên âm, nghĩa tiếng Việt và câu ví dụ từ điển miễn phí
              </span>
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Thẻ trống mới sẽ tự thêm ở cuối danh sách.
            </span>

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
                        tabIndex={-1}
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
                        id={`term-input-${card.id}`}
                        value={card.term}
                        onChange={(val) => handleUpdateCard(card.id, 'term', val)}
                        onSelectWord={(word) => {
                          handleUpdateCard(card.id, 'term', word);
                          handleCardTermBlurOrSelect(card.id, word);
                          const defEl = document.getElementById(`def-input-${card.id}`);
                          if (defEl) defEl.focus();
                        }}
                        onBlur={() => handleCardTermBlurOrSelect(card.id, card.term)}
                        onEnter={() => {
                          handleCardTermBlurOrSelect(card.id, card.term);
                          const defEl = document.getElementById(`def-input-${card.id}`);
                          if (defEl) defEl.focus();
                        }}
                        placeholder="Ví dụ: resilient, accommodate..."
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          background: 'var(--bg-secondary)',
                          border: errorCardId === card.id ? '1px solid #ef4444' : '1px solid var(--border-color)',
                          boxShadow: errorCardId === card.id ? '0 0 0 1px #ef4444' : 'none',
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
                      id={`def-input-${card.id}`}
                      type="text"
                      placeholder="Ví dụ: kiên cường, có khả năng phục hồi nhanh..."
                      value={card.definition}
                      onChange={(e) => handleUpdateCard(card.id, 'definition', e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Tab' && !e.shiftKey) {
                          e.preventDefault();
                          const exEl = document.getElementById(`example-input-${card.id}`);
                          if (exEl) exEl.focus();
                        }
                      }}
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
                              tabIndex={-1}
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
                        {card.aiOptions.definitions
                          .filter((def) => def && typeof def === 'string' && def.trim().length >= 2 && !/\.{2,}$|…$/.test(def.trim()))
                          .map((def, defIdx) => {
                            const isSelected = card.definition.trim() === def.trim();
                            return (
                              <button
                                key={defIdx}
                                type="button"
                                tabIndex={-1}
                                onClick={() => {
                                  if (card.definition.trim() && card.definition.trim() !== def.trim()) {
                                    toast(`Đã đổi sang nghĩa: "${def}"`, { type: 'info', key: `card-def-${card.id}` });
                                  }
                                  handleUpdateCard(card.id, 'definition', def);
                                }}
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
                        id={`example-input-${card.id}`}
                        rows={2}
                        placeholder="She showed a resilient spirit in the face of adversity."
                        value={card.example}
                        onChange={(e) => handleUpdateCard(card.id, 'example', e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab' && !e.shiftKey) {
                            e.preventDefault();
                            const exViEl = document.getElementById(`example-vi-input-${card.id}`);
                            if (exViEl) exViEl.focus();
                          }
                        }}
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
                        id={`example-vi-input-${card.id}`}
                        rows={2}
                        placeholder="Cô ấy đã thể hiện một tinh thần kiên cường khi đối mặt với nghịch cảnh."
                        value={card.example_vi}
                        onChange={(e) => handleUpdateCard(card.id, 'example_vi', e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab' && !e.shiftKey) {
                            const nextCard = cards[index + 1];
                            if (nextCard) {
                              e.preventDefault();
                              const nextTermEl = document.getElementById(`term-input-${nextCard.id}`);
                              if (nextTermEl) nextTermEl.focus();
                            }
                          }
                        }}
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
                        <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>⚡ Nghe tức thì</span>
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
                                  tabIndex={-1}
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
                                  tabIndex={-1}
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
