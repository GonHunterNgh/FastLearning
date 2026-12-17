import React, { useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { getWeakCards } from '../services/srsEngine';

export default function LobbyDeckSelector({
  id = 'lobby-deck-select',
  label = 'Bộ từ ôn luyện:',
  selectedDeckSource = 'current',
  setSelectedDeckSource,
  set,
  sets = [],
  recentLearnedCards = [],
  weakCards = null,
  minCards = 2,
  onSelectSet,
  className = '',
  style = {},
}) {
  const currentCardCount = Array.isArray(set?.cards) ? set.cards.length : 0;
  const recentCount = Array.isArray(recentLearnedCards) ? recentLearnedCards.length : 0;
  const computedWeakCards = useMemo(() => {
    if (Array.isArray(weakCards)) return weakCards;
    const sourceSets = Array.isArray(sets) && sets.length > 0 ? sets : (set ? [set] : []);
    return getWeakCards(sourceSets);
  }, [weakCards, sets, set]);
  const weakCount = computedWeakCards.length;

  return (
    <div className={`lobby-deck-selector-box ${className}`} style={style}>
      <label className="lobby-deck-label" htmlFor={id}>
        <Sparkles size={15} color="var(--accent-blue)" />
        <span>{label}</span>
      </label>
      <select
        id={id}
        className="lobby-deck-select"
        value={selectedDeckSource}
        onChange={(e) => {
          const val = e.target.value;
          if (setSelectedDeckSource) setSelectedDeckSource(val);
          if (val !== 'current' && val !== 'recent' && val !== 'weak' && onSelectSet) {
            onSelectSet(val);
          }
        }}
      >
        <option value="current">
          📁 Bộ hiện tại: {set?.title || 'Chưa chọn'} ({currentCardCount} từ)
        </option>
        {weakCount >= minCards && (
          <option value="weak">
            🔥 Từ hay quên ({weakCount})
          </option>
        )}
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
