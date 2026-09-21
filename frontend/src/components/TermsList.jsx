import React, { useState, useEffect } from 'react';
import { Volume2, Star, Trash2, Plus, Search, Sparkles, Check, Image as ImageIcon, Loader2 } from 'lucide-react';
import { playAudio, fetchBatchPhonetics, suggestWord } from '../services/api';
import { parseCardTerm } from '../services/termParser';
import { getAppSettings } from '../services/storage';

export default function TermsList({
  cards = [],
  onToggleStar,
  onDeleteCard,
  onAddCard,
  onUpdateCardIpa,
  onOpenSettings,
}) {
  const [filterStarred, setFilterStarred] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [playingId, setPlayingId] = useState(null);
  const [loadingIpaId, setLoadingIpaId] = useState(null);

  // New card inline form state
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newTerm, setNewTerm] = useState('');
  const [newDef, setNewDef] = useState('');
  const [newIpa, setNewIpa] = useState('');
  const [newExample, setNewExample] = useState('');
  const [newImageUrl, setNewImageUrl] = useState('');

  // AI suggestion state
  const [suggestion, setSuggestion] = useState(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [selectedImage, setSelectedImage] = useState('');

  // Real-time AI suggestion debounce (450ms)
  useEffect(() => {
    if (!isAddingNew || !newTerm.trim() || newTerm.trim().length < 2) {
      setSuggestion(null);
      setLoadingSuggestion(false);
      return;
    }
    // Don't auto-suggest if user is pasting multi-line or already has POS in parentheses
    if (newTerm.includes('\n') || newTerm.includes('(')) {
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingSuggestion(true);
      try {
        const res = await suggestWord(newTerm.trim());
        if (res) {
          setSuggestion(res);
          if (res.images && res.images.length > 0 && !selectedImage) {
            setSelectedImage(res.images[0]);
          }
        }
      } catch (err) {
        console.warn('AI suggestion warning:', err);
      } finally {
        setLoadingSuggestion(false);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [newTerm, isAddingNew]);

  const handleApplySuggestion = () => {
    if (!suggestion) return;
    const formattedTerm = suggestion.pos
      ? `${suggestion.term} (${suggestion.pos})\n${suggestion.example}`
      : `${suggestion.term}\n${suggestion.example}`;
    setNewTerm(formattedTerm);
    setNewDef(suggestion.definition);
    setNewIpa(suggestion.ipa);
    setNewExample(suggestion.example);
    setNewImageUrl(selectedImage);
    setSuggestion(null);
  };

  const handlePlayWord = async (id, text) => {
    if (!text || playingId) return;
    setPlayingId(id);
    try {
      await playAudio(text);
    } catch (e) {
      console.error(e);
    } finally {
      setPlayingId(null);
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
        onUpdateCardIpa(card.id, ipa);
      } else if (!ipa) {
        alert('Không tìm thấy phiên âm offline cho từ này. Hãy thêm Groq Key trong Cài đặt để AI tạo phiên âm.');
      }
    } catch (err) {
      console.error('Failed to create IPA in TermsList:', err);
    } finally {
      setLoadingIpaId(null);
    }
  };

  const handleSaveNewCard = (e) => {
    e.preventDefault();
    if (!newTerm.trim() || !newDef.trim()) return;

    if (onAddCard) {
      onAddCard({
        id: 'c-' + Date.now(),
        term: newTerm.trim(),
        ipa: newIpa.trim(),
        definition: newDef.trim(),
        example: newExample.trim(),
        imageUrl: newImageUrl || selectedImage || '',
        isStarred: false,
      });
    }

    setNewTerm('');
    setNewDef('');
    setNewIpa('');
    setNewExample('');
    setSelectedImage('');
    setNewImageUrl('');
    setSuggestion(null);
    setIsAddingNew(false);
  };

  // Keyboard shortcut to open Add Card form (Key 'A' or 'N')
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable
      ) {
        if (e.key === 'Escape' && isAddingNew) {
          setIsAddingNew(false);
        }
        return;
      }

      if (e.key === 'a' || e.key === 'A' || e.key === 'n' || e.key === 'N') {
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

  const filteredCards = cards.filter((card) => {
    if (filterStarred && !card.isStarred) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTerm = card.term.toLowerCase().includes(q);
      const matchDef = card.definition.toLowerCase().includes(q);
      return matchTerm || matchDef;
    }
    return true;
  });

  return (
    <div className="terms-section">
      <div className="terms-header">
        <div className="terms-title">
          <span>Danh sách từ vựng</span>
          <span className="terms-count-badge">{cards.length}</span>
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
              style={{ paddingLeft: 36, paddingRight: 12, height: 38 }}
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

          {/* Add card */}
          <button
            type="button"
            className="btn btn-secondary terms-btn-add"
            style={{ height: 38 }}
            onClick={() => setIsAddingNew(!isAddingNew)}
            title="Thêm từ mới vào học phần (Phím A hoặc N)"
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
          }}
        >
          {!getAppSettings().groqApiKey && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'rgba(66, 85, 255, 0.08)',
                border: '1px solid rgba(66, 85, 255, 0.2)',
                borderRadius: 'var(--radius-sm)',
                padding: '6px 10px',
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <span>💡 Chưa có Groq Key. Thêm key miễn phí để AI tự gợi ý nghĩa & ví dụ.</span>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#ffcd1f',
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontSize: 12,
                    textDecoration: 'underline',
                    padding: 0,
                    whiteSpace: 'nowrap',
                    marginLeft: 8,
                  }}
                >
                  Thêm key
                </button>
              )}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Thuật ngữ tiếng Anh (*)</span>
                {loadingSuggestion && (
                  <span style={{ fontSize: 11, color: '#93c5fd', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Loader2 size={12} className="spin" /> AI Groq đang phân tích...
                  </span>
                )}
              </label>
              <input
                type="text"
                className="form-input"
                placeholder="Ví dụ: extraordinary (gõ chữ để AI gợi ý tức thì)"
                value={newTerm}
                onChange={(e) => setNewTerm(e.target.value)}
                autoFocus
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">Phiên âm IPA (tùy chọn)</label>
              <input
                type="text"
                className="form-input"
                placeholder="Ví dụ: /ɪkˈstrɔː.dɪn.ər.i/"
                value={newIpa}
                onChange={(e) => setNewIpa(e.target.value)}
              />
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

                {/* 4 Contextual Image Thumbnails */}
                {suggestion.images && suggestion.images.length > 0 && (
                  <div className="ai-suggestion-images-section">
                    <span className="ai-suggestion-images-label">
                      📷 Chọn ảnh phù hợp với ngữ cảnh (click để chọn):
                    </span>
                    <div className="suggestion-thumbs-grid">
                      {suggestion.images.map((imgUrl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className={`suggestion-thumb-btn ${selectedImage === imgUrl ? 'active' : ''}`}
                          onClick={() => setSelectedImage(imgUrl)}
                          title="Chọn ảnh này"
                        >
                          <img src={imgUrl} alt="" className="suggestion-thumb-img" />
                          {selectedImage === imgUrl && (
                            <div className="suggestion-thumb-check">
                              <Check size={10} strokeWidth={3} />
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Định nghĩa tiếng Việt (*)</label>
            <input
              type="text"
              className="form-input"
              placeholder="Ví dụ: phi thường, lạ thường"
              value={newDef}
              onChange={(e) => setNewDef(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Câu ví dụ tiếng Anh (tùy chọn)</label>
            <input
              type="text"
              className="form-input"
              placeholder="Ví dụ: She has an extraordinary talent for music."
              value={newExample}
              onChange={(e) => setNewExample(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setIsAddingNew(false)}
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
          style={{
            background: 'var(--bg-card)',
            padding: 32,
            borderRadius: 'var(--radius-md)',
            textAlign: 'center',
            color: 'var(--text-secondary)',
          }}
        >
          {filterStarred
            ? 'Chưa có từ nào được gắn sao trong học phần này.'
            : 'Không tìm thấy từ vựng phù hợp.'}
        </div>
      ) : (
        filteredCards.map((card) => {
          const parsed = parseCardTerm(card.term);
          return (
            <div key={card.id} className="term-card-row">
              {/* Left: Term + POS + IPA + Audio */}
              <div className="term-col-left">
                {card.imageUrl && (
                  <img
                    src={card.imageUrl}
                    alt=""
                    className="term-row-thumb"
                    onError={(e) => { e.target.style.display = 'none'; }}
                  />
                )}
                <div className="term-word-header">
                  <button
                    className={`btn btn-icon btn-audio ${playingId === card.id ? 'playing' : ''}`}
                    style={{ width: 34, height: 34, flexShrink: 0 }}
                    onClick={() => handlePlayWord(card.id, parsed.cleanWord || card.term)}
                    title="Phát âm từ vựng"
                  >
                    <Volume2 size={16} />
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="term-word-title">{parsed.cleanWord || card.term}</span>
                    {parsed.pos && (
                      <span className="pos-pill-badge" style={{ padding: '2px 8px', fontSize: 11 }}>
                        <span className="pos-tag">({parsed.pos.tag})</span>
                        <span className="pos-label-vi">{parsed.pos.label}</span>
                      </span>
                    )}
                  </div>
                </div>

                {card.ipa ? (
                  <span className="term-ipa-badge">{card.ipa}</span>
                ) : (
                  <button
                    type="button"
                    className="btn-create-ipa-small"
                    style={{ marginTop: 4 }}
                    onClick={(e) => handleCreateIpa(card, e)}
                    disabled={loadingIpaId === card.id}
                    title="Tạo phiên âm IPA cho từ này"
                  >
                    <Sparkles size={11} />
                    <span>{loadingIpaId === card.id ? 'Đang tạo...' : '+ Tạo IPA'}</span>
                  </button>
                )}

              </div>

            {/* Mid: Definition + Example (Exact 1 instance) */}
            <div className="term-col-mid">
              <div className="term-definition">{card.definition}</div>
              {(card.example || parsed.exampleText) && (
                <div className="term-example-small" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>"{card.example || parsed.exampleText}"</span>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ padding: 2, width: 22, height: 22, minWidth: 22, borderRadius: '50%', color: '#7282ff' }}
                    onClick={() => handlePlayWord(card.id, card.example || parsed.exampleText)}
                    title="Nghe đọc câu ví dụ"
                  >
                    <Volume2 size={13} />
                  </button>
                  {card.example_vi && <span style={{ color: 'var(--text-secondary)' }}> — {card.example_vi}</span>}
                </div>
              )}
            </div>

            {/* Right: Actions */}
            <div className="term-col-actions">
              <button
                className={`btn btn-icon btn-star ${card.isStarred ? 'starred' : ''}`}
                onClick={() => onToggleStar(card.id)}
                title={card.isStarred ? 'Bỏ sao' : 'Gắn sao từ khó'}
              >
                <Star size={18} fill={card.isStarred ? 'currentColor' : 'none'} />
              </button>

              <button
                className="btn btn-icon btn-ghost"
                onClick={() => {
                  if (confirm(`Xóa từ "${card.term}" khỏi học phần?`)) {
                    onDeleteCard(card.id);
                  }
                }}
                title="Xóa từ"
              >
                <Trash2 size={18} />
              </button>
            </div>
          </div>
        );
      })
      )}
    </div>
  );
}
