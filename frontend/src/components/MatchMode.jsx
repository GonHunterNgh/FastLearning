import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import confetti from 'canvas-confetti';
import {
  Gamepad2,
  Trophy,
  RotateCw,
  ArrowLeft,
  Timer,
  CheckCircle2,
  Volume2,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import { parseCardTerm, resolvePos, sanitizeDisplayIpa } from '../services/termParser';
import { playAudio } from '../services/api';
import { audioPrefetchManager } from '../services/audioPrefetchManager';
import {
  generateMatchTilesPaged,
  checkMatch,
  formatTime,
  getSetHighScore,
  saveSetHighScore,
} from '../services/matchEngine';

export default function MatchMode({
  set,
  sets = [],
  recentLearnedCards = [],
  onSelectSet,
  onBackToLearn,
}) {
  const [selectedDeckSource, setSelectedDeckSource] = useState('current');
  const [pairCountChoice, setPairCountChoice] = useState(6);
  const [gameState, setGameState] = useState('lobby'); // 'lobby' | 'playing' | 'victory'
  const [tiles, setTiles] = useState([]);
  const [selectedTile, setSelectedTile] = useState(null);
  const [matchedIds, setMatchedIds] = useState(new Set());
  const [wrongIds, setWrongIds] = useState(new Set());

  const [elapsedMs, setElapsedMs] = useState(0);
  const [finalTime, setFinalTime] = useState(0);
  const [timerActive, setTimerActive] = useState(false);
  const [penaltyFlash, setPenaltyFlash] = useState(false);
  const [roundIndex, setRoundIndex] = useState(0);
  const orderRef = useRef([]); // thứ tự deck đã trộn của game hiện tại (các ván paging không overlap)
  const deckLenRef = useRef(0);

  // Compute effective deck based on user choice
  const effectiveDeck = useMemo(() => {
    if (selectedDeckSource === 'recent' && recentLearnedCards.length >= 2) {
      return {
        id: 'recent',
        title: 'Các từ vừa học gần nhất',
        cards: recentLearnedCards,
      };
    }
    if (selectedDeckSource !== 'current' && selectedDeckSource !== 'recent') {
      const target = sets.find((s) => s.id === selectedDeckSource);
      if (target && Array.isArray(target.cards)) {
        return target;
      }
    }
    return set || { id: 'default', title: 'Học phần', cards: [] };
  }, [selectedDeckSource, recentLearnedCards, sets, set]);

  const effectiveCards = effectiveDeck?.cards || [];

  // Total pairs in this round (selectable, capped by deck size)
  // ponytail: 18/ván ceiling, multi-round khi deck lớn đo được
  const totalPairs = useMemo(() => {
    if (!effectiveCards || effectiveCards.length === 0) return 0;
    return Math.min(pairCountChoice, 18, effectiveCards.length);
  }, [effectiveCards, pairCountChoice]);

  const [highScore, setHighScore] = useState(() => (effectiveDeck?.id ? getSetHighScore(`${effectiveDeck.id}:${Math.min(pairCountChoice, 18, (effectiveDeck?.cards || []).length)}`) : null));
  const [isNewRecord, setIsNewRecord] = useState(false);

  const timerRef = useRef(null);
  const startTimeRef = useRef(0);
  const penaltyOffsetRef = useRef(0);
  const wrongTimerRef = useRef(null);
  const penaltyTimerRef = useRef(null);

  // Update high score when effective deck or pair count changes
  useEffect(() => {
    if (effectiveDeck?.id) {
      setHighScore(getSetHighScore(`${effectiveDeck.id}:${totalPairs}`));
    }
  }, [effectiveDeck?.id, totalPairs]);

  // Start a paged round (multi-round phủ hết deck, mỗi ván timer + kỷ lục riêng)
  const startRound = useCallback((idx) => {
    const order = orderRef.current.length > 0 ? orderRef.current : effectiveCards;
    if (!order || order.length === 0) return;

    const newTiles = generateMatchTilesPaged(order, totalPairs, idx * totalPairs);
    setTiles(newTiles);
    const roundCards = newTiles
      .filter((t) => t.type === 'term')
      .map((t) => order.find((c) => c.id === t.cardId))
      .filter(Boolean);
    audioPrefetchManager.prefetchCardsNow(roundCards);
    setSelectedTile(null);
    setMatchedIds(new Set());
    setWrongIds(new Set());
    setIsNewRecord(false);
    setPenaltyFlash(false);
    setRoundIndex(idx);

    penaltyOffsetRef.current = 0;
    startTimeRef.current = Date.now();
    setElapsedMs(0);
    setFinalTime(0);
    setTimerActive(true);
    setGameState('playing');
  }, [effectiveCards, totalPairs]);

  // Start new game: trộn lại thứ tự deck rồi đánh ván 0
  const handleStartGame = useCallback(() => {
    if (!effectiveCards || effectiveCards.length === 0) return;
    const shuffled = [...effectiveCards];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    orderRef.current = shuffled;
    deckLenRef.current = shuffled.length;
    startRound(0);
  }, [effectiveCards, startRound]);

  const deckLen = deckLenRef.current || effectiveCards.length;
  const totalRounds = Math.max(1, Math.ceil(deckLen / Math.max(1, totalPairs)));
  const remainingCount = Math.max(0, deckLen - (roundIndex + 1) * totalPairs);

  // Stopwatch timer loop
  useEffect(() => {
    if (timerActive) {
      timerRef.current = setInterval(() => {
        const now = Date.now();
        const baseElapsed = now - startTimeRef.current;
        setElapsedMs(baseElapsed + penaltyOffsetRef.current);
      }, 200);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timerActive]);

  // Clear pending timeouts on unmount
  useEffect(() => {
    return () => {
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
      if (penaltyTimerRef.current) clearTimeout(penaltyTimerRef.current);
    };
  }, []);

  // Tile click handler
  const handleTileClick = useCallback(
    (tile) => {
      if (gameState !== 'playing' || matchedIds.has(tile.id) || wrongIds.size > 0) {
        return;
      }

      // If clicked the currently selected tile, deselect it
      if (selectedTile && selectedTile.id === tile.id) {
        setSelectedTile(null);
        return;
      }

      // If tile is a term, optionally play pronunciation
      if (tile.type === 'term') {
        const cleanWord = parseCardTerm(tile.text)?.cleanWord || tile.text;
        playAudio(cleanWord).catch(() => {});
      }

      // First tile of the pair
      if (!selectedTile) {
        setSelectedTile(tile);
        return;
      }

      // Second tile of the pair -> Check match!
      const isMatch = checkMatch(selectedTile, tile);

      if (isMatch) {
        // MATCHED!
        const nextMatched = new Set(matchedIds);
        nextMatched.add(selectedTile.id);
        nextMatched.add(tile.id);
        setMatchedIds(nextMatched);
        setSelectedTile(null);

        // Check if all pairs are solved
        if (nextMatched.size === tiles.length) {
          setTimerActive(false);
          const finalTimeMs = (Date.now() - startTimeRef.current) + penaltyOffsetRef.current;
          setElapsedMs(finalTimeMs);
          setFinalTime(finalTimeMs);

          // Check & save high score (Đồng bộ 1 nguồn thời gian finalTimeMs chống lệch kỷ lục A8)
          if (effectiveDeck?.id) {
            const scoreResult = saveSetHighScore(`${effectiveDeck.id}:${totalPairs}`, finalTimeMs);
            setIsNewRecord(scoreResult.isNewRecord);
            setHighScore(scoreResult.bestTime);
          }

          try {
            confetti({
              particleCount: 80,
              spread: 80,
              ticks: 60,
              origin: { y: 0.55 },
            });
          } catch (e) {}

          setGameState('victory');
        }
      } else {
        // WRONG!
        const nextWrong = new Set([selectedTile.id, tile.id]);
        setWrongIds(nextWrong);
        setSelectedTile(null);

        // Apply +1.0s penalty
        penaltyOffsetRef.current += 1000;
        setElapsedMs((prev) => prev + 1000);
        setPenaltyFlash(true);

        if (penaltyTimerRef.current) clearTimeout(penaltyTimerRef.current);
        penaltyTimerRef.current = setTimeout(() => {
          setPenaltyFlash(false);
        }, 800);

        if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
        wrongTimerRef.current = setTimeout(() => {
          setWrongIds(new Set());
        }, 500);
      }
    },
    [gameState, matchedIds, wrongIds, selectedTile, tiles.length, effectiveDeck, totalPairs]
  );

  // If effective deck has too few cards
  if (!effectiveCards || effectiveCards.length < 4) {
    return (
      <div className="study-mode-container">
        <div className="srs-complete-card">
          <AlertCircle size={48} color="#fa8c16" style={{ margin: '0 auto 16px' }} />
          <h2 className="resume-title">Cần ít nhất 4 thẻ</h2>
          <p className="resume-desc">
            Vui lòng thêm thêm từ vựng vào học phần <strong>{set?.title}</strong> để bắt đầu trò chơi ghép thẻ nối từ!
          </p>
          <div className="resume-actions" style={{ marginTop: 20 }}>
            <button type="button" className="btn btn-primary" onClick={onBackToLearn}>
              <ArrowLeft size={16} />
              <span>Về Flashcard</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // LOBBY STATE
  if (gameState === 'lobby') {
    return (
      <div className="study-mode-container">
        <div className="match-lobby-card">
          <div className="match-game-icon-badge">
            <Gamepad2 size={44} />
          </div>

          <h2 className="match-lobby-title">Trò Chơi Ghép Thẻ</h2>
          <p className="match-lobby-desc">
            Nhiệm vụ của bạn là ghép nối các cặp <strong>Từ tiếng Anh</strong> và <strong>Nghĩa tiếng Việt</strong> tương ứng càng nhanh càng tốt.
          </p>

          {/* Flexible Deck Selector */}
          <div className="lobby-deck-selector-box">
            <label className="lobby-deck-label" htmlFor="match-deck-select">
              <Sparkles size={15} color="#4255ff" />
              <span>Bộ từ dùng để ghép thẻ:</span>
            </label>
            <select
              id="match-deck-select"
              className="lobby-deck-select"
              value={selectedDeckSource}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDeckSource(val);
                if (val !== 'current' && val !== 'recent' && onSelectSet) {
                  onSelectSet(val);
                }
              }}
            >
              <option value="current">
                📁 Bộ hiện tại: {set?.title || 'Chưa chọn'} ({set?.cards?.length || 0} từ)
              </option>
              {recentLearnedCards.length >= 2 && (
                <option value="recent">
                  ⭐ Các từ vừa học gần nhất ({recentLearnedCards.length} từ)
                </option>
              )}
              {sets
                .filter((s) => s.id !== set?.id && Array.isArray(s.cards) && s.cards.length >= 2)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    📚 {s.title} ({s.cards.length} từ)
                  </option>
                ))}
            </select>
          </div>

          {/* Pair count selector */}
          <div className="lobby-deck-selector-box">
            <label className="lobby-deck-label" htmlFor="match-pair-count-select">
              <Gamepad2 size={15} color="#4255ff" />
              <span>Số cặp mỗi ván:</span>
            </label>
            <select
              id="match-pair-count-select"
              className="lobby-deck-select"
              value={pairCountChoice}
              onChange={(e) => setPairCountChoice(Number(e.target.value))}
            >
              <option value={6}>6 cặp</option>
              <option value={12}>12 cặp</option>
              <option value={18}>18 cặp</option>
              <option value={effectiveCards.length}>Tất cả (tối đa 18/ván)</option>
            </select>
          </div>

          <div className="match-rules-box">
            <div className="rule-item">
              <span className="rule-bullet">⚡</span>
              <span>Ghép đúng: 2 thẻ sẽ tự động biến mất.</span>
            </div>
            <div className="rule-item">
              <span className="rule-bullet">⚠️</span>
              <span>Ghép sai: Thẻ sẽ rung đỏ và bạn bị <strong>phạt +1.0 giây</strong> vào tổng thời gian!</span>
            </div>
          </div>

          {highScore !== null && (
            <div className="match-highscore-banner">
              <Trophy size={20} color="#ffcd1f" />
              <span>
                Kỷ lục nhanh nhất của bạn: <strong>{formatTime(highScore)}</strong>
              </span>
            </div>
          )}

          <div className="resume-actions" style={{ marginTop: 28 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onBackToLearn}
              title="Quay lại Flashcard"
            >
              <ArrowLeft size={16} />
              <span>Về Flashcard</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-lg match-start-btn"
              onClick={handleStartGame}
            >
              <Sparkles size={18} />
              <span>Bắt đầu ghép thẻ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // VICTORY STATE
  if (gameState === 'victory') {
    return (
      <div className="study-mode-container">
        <div className="match-victory-card">
          <div className="resume-icon-badge" style={{ background: 'rgba(255, 205, 31, 0.15)', color: '#ffcd1f' }}>
            <Trophy size={48} />
          </div>

          {isNewRecord && (
            <div className="match-new-record-tag">
              🏆 KỶ LỤC MỚI ĐÃ ĐƯỢC THIẾT LẬP!
            </div>
          )}

          <h2 className="resume-title" style={{ marginTop: 8 }}>
            {remainingCount > 0 ? `Xong ván ${roundIndex + 1}/${totalRounds}!` : 'Tuyệt đỉnh! Bạn đã hoàn thành xuất sắc!'}
          </h2>

          <div className="match-final-time-box">
            <span className="time-label">Thời gian hoàn thành:</span>
            <span className="time-val">{formatTime(finalTime || elapsedMs)}</span>
          </div>

          <p className="resume-desc" style={{ marginTop: 12 }}>
            Kỷ lục tốt nhất hiện tại: <strong>{formatTime(isNewRecord ? (finalTime || elapsedMs) : (highScore || finalTime || elapsedMs))}</strong>
          </p>

          <div className="resume-actions" style={{ marginTop: 28 }}>
            <button type="button" className="btn btn-secondary" onClick={onBackToLearn}>
              <ArrowLeft size={16} />
              <span>Về Flashcard</span>
            </button>
            {remainingCount > 0 ? (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => startRound(roundIndex + 1)}
              >
                <RotateCw size={18} />
                <span>Ván tiếp theo (còn {remainingCount} từ)</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={handleStartGame}
              >
                <RotateCw size={18} />
                <span>Chơi ván mới</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // PLAYING STATE
  const matchedPairsCount = Math.floor(matchedIds.size / 2);

  return (
    <div className="study-mode-container">
      {/* Top Controls Bar */}
      <div className="match-play-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => {
              setTimerActive(false);
              setGameState('lobby');
            }}
            title="Dừng trận đấu về sảnh"
          >
            <ArrowLeft size={18} />
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onBackToLearn}
            style={{ fontSize: 13, gap: 4, padding: '6px 10px' }}
            title="Quay lại Flashcard"
          >
            <span>Về Flashcard</span>
          </button>
        </div>

        {/* Live Timer Badge */}
        <div className={`match-timer-badge ${penaltyFlash ? 'penalty' : ''}`}>
          <Timer size={18} />
          <span className="match-timer-digits">{formatTime(elapsedMs)}</span>
          {penaltyFlash && <span className="match-penalty-popup">+1.0s</span>}
        </div>

        {/* Pairs progress */}
        <div className="match-pairs-counter">
          Đã ghép: <strong>{(matchedPairsCount ?? 0)} / {(totalPairs ?? 0)}</strong>
        </div>
      </div>

      {/* 12 Tiles Board Grid (4x3) */}
      <div className="match-grid">
        {tiles.map((tile) => {
          const isSelected = selectedTile?.id === tile.id;
          const isMatched = matchedIds.has(tile.id);
          const isWrong = wrongIds.has(tile.id);

          const parsed = tile.type === 'term' ? parseCardTerm(tile.text) : null;

          return (
            <div
              key={tile.id}
              className={`match-tile ${isSelected ? 'selected' : ''} ${isMatched ? 'matched' : ''} ${
                isWrong ? 'wrong' : ''
              } ${tile.type === 'term' ? 'tile-term' : 'tile-def'}`}
              onClick={() => handleTileClick(tile)}
              tabIndex={0}
              role="button"
              aria-label={tile.text}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleTileClick(tile);
                }
              }}
            >
              {tile.type === 'term' ? (
                <div className="match-tile-content">
                  <span className="match-tile-word">{parsed?.cleanWord || tile.text}</span>
                  {(parsed?.pos || resolvePos(tile.pos)) && (
                    <span className="pos-pill-badge" style={{ fontSize: 10, padding: '2px 6px', marginTop: 4 }}>
                      <span className="pos-tag">({(parsed?.pos || resolvePos(tile.pos)).tag})</span>
                      <span className="pos-label-vi">{(parsed?.pos || resolvePos(tile.pos)).label}</span>
                    </span>
                  )}
                  {tile.ipa && <span className="match-tile-ipa">{sanitizeDisplayIpa(tile.ipa, parsed?.cleanWord || tile.text)}</span>}
                </div>
              ) : (
                <div className="match-tile-content">
                  {tile.imageUrl && (
                    <img
                      src={tile.imageUrl}
                      alt=""
                      className="match-tile-thumb"
                      onError={(e) => { e.target.style.display = 'none'; }}
                    />
                  )}
                  <span className="match-tile-def">{tile.text}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Keyboard Accessibility Hint (B4/A11) */}
      <div style={{ textAlign: 'center', marginTop: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
        ⌨️ Mẹo: Sử dụng phím <kbd style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: 4 }}>Tab</kbd> để di chuyển giữa các thẻ và <kbd style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: 4 }}>Enter</kbd> / <kbd style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 6px', borderRadius: 4 }}>Space</kbd> để chọn ghép đôi.
      </div>
    </div>
  );
}
