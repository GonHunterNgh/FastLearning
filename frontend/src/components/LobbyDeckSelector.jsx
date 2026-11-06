import React from 'react';
import { Sparkles } from 'lucide-react';

export default function LobbyDeckSelector({
  id = 'lobby-deck-select',
  label = 'Bộ từ ôn luyện:',
  selectedDeckSource = 'current',
  setSelectedDeckSource,
  set,
  sets = [],
  recentLearnedCards = [],
  minCards = 2,
  onSelectSet,
  className = '',
  style = {},
}) {
  const currentCardCount = Array.isArray(set?.cards) ? set.cards.length : 0;
  const recentCount = Array.isArray(recentLearnedCards) ? recentLearnedCards.length : 0;

  return (
    <div className={`lobby-deck-selector-box ${className}`} style={style}>
      <label className="lobby-deck-label" htmlFor={id}>
        <Sparkles size={15} color="#4255ff" />
        <span>{label}</span>
      </label>
      <select
        id={id}
        className="lobby-deck-select"
        value={selectedDeckSource}
        onChange={(e) => {
          const val = e.target.value;
          if (setSelectedDeckSource) setSelectedDeckSource(val);
          if (val !== 'current' && val !== 'recent' && onSelectSet) {
            onSelectSet(val);
          }
        }}
      >
        <option value="current">
          📁 Bộ hiện tại: {set?.title || 'Chưa chọn'} ({currentCardCount} từ)
        </option>
        {recentCount >= minCards && (
          <option value="recent">
            ⭐ Các từ vừa học gần nhất ({recentCount} từ)
          </option>
        )}
        {sets
          .filter((s) => s.id !== set?.id && Array.isArray(s.cards) && s.cards.length >= minCards)
          .map((s) => (
            <option key={s.id} value={s.id}>
              📚 {s.title} ({s.cards.length} từ)
            </option>
          ))}
      </select>
    </div>
  );
}
