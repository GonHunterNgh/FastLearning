import React, { useState } from 'react';
import { Volume2, Star, Trash2, Plus, Search, Filter } from 'lucide-react';
import { playAudio } from '../services/api';
import { parseCardTerm } from '../services/termParser';

export default function TermsList({
  cards = [],
  onToggleStar,
  onDeleteCard,
  onAddCard,
}) {
  const [filterStarred, setFilterStarred] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [playingId, setPlayingId] = useState(null);

  // New card inline form state
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newTerm, setNewTerm] = useState('');
  const [newDef, setNewDef] = useState('');
  const [newIpa, setNewIpa] = useState('');
  const [newExample, setNewExample] = useState('');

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
        isStarred: false,
      });
    }

    setNewTerm('');
    setNewDef('');
    setNewIpa('');
    setNewExample('');
    setIsAddingNew(false);
  };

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
          <span>Thuật ngữ trong học phần này</span>
          <span className="terms-count-badge">{cards.length}</span>
        </div>

        <div className="terms-filter-actions">
          {/* Search Box */}
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search
              size={16}
              style={{ position: 'absolute', left: 12, color: 'var(--text-secondary)' }}
            />
            <input
              type="text"
              placeholder="Tìm kiếm từ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="form-input"
              style={{ paddingLeft: 36, paddingRight: 12, width: 180, height: 38 }}
            />
          </div>

          {/* Filter Starred */}
          <button
            className={`btn ${filterStarred ? 'btn-primary' : 'btn-secondary'}`}
            style={{ height: 38 }}
            onClick={() => setFilterStarred(!filterStarred)}
            title="Lọc các từ có gắn sao"
          >
            <Star size={16} fill={filterStarred ? '#ffffff' : 'none'} />
            <span>{filterStarred ? 'Đang lọc sao' : 'Từ có sao'}</span>
          </button>

          {/* Add card */}
          <button
            className="btn btn-secondary"
            style={{ height: 38 }}
            onClick={() => setIsAddingNew(!isAddingNew)}
          >
            <Plus size={16} />
            <span>Thêm từ</span>
          </button>
        </div>
      </div>

      {/* Inline Add Card Form */}
      {isAddingNew && (
        <form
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
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">Thuật ngữ tiếng Anh (*)</label>
              <input
                type="text"
                className="form-input"
                placeholder="Ví dụ: extraordinary"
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

                {card.ipa && <span className="term-ipa-badge">{card.ipa}</span>}

                {/* Example context if present on front */}
                {parsed.exampleText && (
                  <div className="term-example-small" style={{ marginTop: 4 }}>
                    <span>"{parsed.exampleText}"</span>
                  </div>
                )}
              </div>

            {/* Mid: Definition + Example */}
            <div className="term-col-mid">
              <div className="term-definition">{card.definition}</div>
              {card.example && (
                <div className="term-example-small">
                  <span>"{card.example}"</span>
                  {card.example_vi && <span> — {card.example_vi}</span>}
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
