import React, { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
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
import { playAudio, stopAudio } from '../services/api';
import { audioPrefetchManager } from '../services/audioPrefetchManager';
import { getWeakCards } from '../services/srsEngine';
import {
  generateMatchTilesPaged,
  checkMatch,
  formatTime,
  getSetHighScore,
  saveSetHighScore,
} from '../services/matchEngine';
import LobbyDeckSelector from './LobbyDeckSelector';

const MatchTimer = memo(function MatchTimer({
  timerActive,
  startTimeRef,
  penaltyOffsetRef,
  penaltyFlash,
  penaltyTick,
  roundKey,
}) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    setElapsedMs(0);
  }, [roundKey]);

  useEffect(() => {
    if (!timerActive) return undefined;
    const sync = () => {
      const baseElapsed = Date.now() - startTimeRef.current;
      setElapsedMs(Math.max(0, baseElapsed + penaltyOffsetRef.current));
    };
    sync();
    const id = setInterval(sync, 200);
    return () => clearInterval(id);
  }, [timerActive, startTimeRef, penaltyOffsetRef, penaltyTick]);

  return (
    <div className={`match-timer-badge ${penaltyFlash ? 'penalty' : ''}`}>
      <Timer size={18} />
      <span className="match-timer-digits">{formatTime(elapsedMs)}</span>
      {penaltyFlash && <span className="match-penalty-popup">+1.0s</span>}
    </div>
  );
});

function getDefaultMatchPairCount() {
  if (typeof window !== 'undefined' && (window.innerHeight < 720 || window.innerWidth <= 430)) {
    return 4;
  }
  return 6;
}

export default function MatchMode({
  set,
  sets = [],
  recentLearnedCards = [],
  onSelectSet,
  onBackToLearn,
}) {
  const [selectedDeckSource, setSelectedDeckSource] = useState('current');
  const [pairCountChoice, setPairCountChoice] = useState(getDefaultMatchPairCount);
  const [gameState, setGameState] = useState('lobby'); // 'lobby' | 'playing' | 'victory'
  const [tiles, setTiles] = useState([]);
  const [selectedTile, setSelectedTile] = useState(null);
  const [matchedIds, setMatchedIds] = useState(new Set());
  const [wrongIds, setWrongIds] = useState(new Set());

  const [finalTime, setFinalTime] = useState(0);
  const [timerActive, setTimerActive] = useState(false);
  const [penaltyFlash, setPenaltyFlash] = useState(false);
  const [penaltyTick, setPenaltyTick] = useState(0);
  const [roundKey, setRoundKey] = useState(0);
  const [roundIndex, setRoundIndex] = useState(0);
  const orderRef = useRef([]); // thứ tự deck đã trộn của game hiện tại (các ván paging không overlap)
  const deckLenRef = useRef(0);

  const weakDeckCards = useMemo(() => {
    const sourceSets = Array.isArray(sets) && sets.length > 0 ? sets : (set ? [set] : []);
    return getWeakCards(sourceSets);
  }, [sets, set]);

  // Compute effective deck based on user choice
  const effectiveDeck = useMemo(() => {
    if (selectedDeckSource === 'weak' && weakDeckCards.length >= 2) {
      return {
        id: 'weak',
        title: 'Từ hay quên',
        cards: weakDeckCards,
      };
    }
    if (selectedDeckSource === 'recent' && recentLearnedCards.length >= 2) {
      return {
        id: 'recent',
        title: 'Các từ vừa học gần nhất',
        cards: recentLearnedCards,
      };
    }
    if (selectedDeckSource !== 'current' && selectedDeckSource !== 'recent' && selectedDeckSource !== 'weak') {
      const target = sets.find((s) => s.id === selectedDeckSource);
      if (target && Array.isArray(target.cards)) {
        return target;
      }
    }
    return set || { id: 'default', title: 'Học phần', cards: [] };
  }, [selectedDeckSource, weakDeckCards, recentLearnedCards, sets, set]);

  const effectiveCards = effectiveDeck?.cards || [];

  // Total pairs in this round (selectable, capped by deck size)
  // ponytail: 18/ván ceiling, multi-round khi deck lớn đo được
  const totalPairs = useMemo(() => {
    if (!effectiveCards || effectiveCards.length === 0) return 0;
    return Math.min(pairCountChoice, 18, effectiveCards.length);
  }, [effectiveCards, pairCountChoice]);

  const [highScore, setHighScore] = useState(() => (effectiveDeck?.id ? getSetHighScore(`${effectiveDeck.id}:${Math.min(pairCountChoice, 18, (effectiveDeck?.cards || []).length)}`) : null));
  const [isNewRecord, setIsNewRecord] = useState(false);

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
    audioPrefetchManager.prefetchCardsNow(roundCards, undefined, { headwordsOnly: true });
    setSelectedTile(null);
    setMatchedIds(new Set());
    setWrongIds(new Set());
    setIsNewRecord(false);
    setPenaltyFlash(false);
    setRoundIndex(idx);

    penaltyOffsetRef.current = 0;
    startTimeRef.current = Date.now();
    setFinalTime(0);
    setRoundKey((k) => k + 1);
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

  // Clear pending timeouts & stop audio on unmount
  useEffect(() => {
    return () => {
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
      if (penaltyTimerRef.current) clearTimeout(penaltyTimerRef.current);
      stopAudio();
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
          setFinalTime(finalTimeMs);

          // Check & save high score (Đồng bộ 1 nguồn thời gian finalTimeMs chống lệch kỷ lục A8)
          if (effectiveDeck?.id) {
            const scoreResult = saveSetHighScore(`${effectiveDeck.id}:${totalPairs}`, finalTimeMs);
            setIsNewRecord(scoreResult.isNewRecord);
            setHighScore(scoreResult.bestTime);
          }

          import('canvas-confetti')
            .then(({ default: confetti }) => {
              confetti({
                particleCount: 80,
                spread: 80,
                ticks: 60,
                origin: { y: 0.55 },
              });
            })
            .catch(() => {});

          setGameState('victory');
        }
      } else {
        // WRONG!
        const nextWrong = new Set([selectedTile.id, tile.id]);
        setWrongIds(nextWrong);
        setSelectedTile(null);

        // Apply +1.0s penalty
        penaltyOffsetRef.current += 1000;
        setPenaltyTick((t) => t + 1);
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
            Học phần <strong>{set?.title || 'này'}</strong> hiện có ít hơn 4 từ. Bạn có thể chọn học phần khác bên dưới hoặc quay lại Flashcard!
          </p>
          <div style={{ margin: '16px 0', textAlign: 'left' }}>
            <LobbyDeckSelector
              id="match-few-cards-deck-select"
              label="Đổi sang học phần khác có từ vựng:"
              selectedDeckSource={selectedDeckSource}
              setSelectedDeckSource={setSelectedDeckSource}
              set={set}
              sets={sets}
              recentLearnedCards={recentLearnedCards}
              minCards={4}
              onSelectSet={onSelectSet}
            />
          </div>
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

          {/* Unified Lobby Config Panel: Deck + Pair Count */}
          <div className="lobby-config-group">
            <LobbyDeckSelector
              id="match-lobby-deck-select"
              label="Bộ từ ghép thẻ"
              selectedDeckSource={selectedDeckSource}
              setSelectedDeckSource={setSelectedDeckSource}
              set={set}
              sets={sets}
              recentLearnedCards={recentLearnedCards}
              weakCards={weakDeckCards}
              minCards={4}
              onSelectSet={onSelectSet}
            />

            <div className="lobby-deck-selector-box">
              <span className="lobby-deck-label" id="match-pair-count-label">
                <Gamepad2 size={15} color="var(--accent-blue)" />
                <span>Số cặp mỗi ván</span>
              </span>
              <div
                className="lobby-pair-pills"
                role="radiogroup"
                aria-labelledby="match-pair-count-label"
              >
                {(() => {
                  const pairOptions = [
                    ...[4, 6, 12, 18]
                      .filter((n) => n < effectiveCards.length)
                      .map((n) => ({ value: n, label: `${n} cặp` })),
                    {
                      value: effectiveCards.length,
                      label: effectiveCards.length > 18 ? 'Tất cả (18/ván)' : `Tất cả (${effectiveCards.length})`,
                    },
                  ];
                  const handleRadioKeyDown = (e, idx) => {
                    let nextIdx = null;
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      nextIdx = (idx + 1) % pairOptions.length;
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      nextIdx = (idx - 1 + pairOptions.length) % pairOptions.length;
                    } else if (e.key === 'Home') {
                      nextIdx = 0;
                    } else if (e.key === 'End') {
                      nextIdx = pairOptions.length - 1;
                    }
                    if (nextIdx === null) return;
                    e.preventDefault();
                    setPairCountChoice(pairOptions[nextIdx].value);
                    const group = e.currentTarget.parentElement;
                    const radios = group?.querySelectorAll('[role="radio"]');
                    radios?.[nextIdx]?.focus();
                  };
                  return pairOptions.map((opt, idx) => {
                    const isActive =
                      opt.value === effectiveCards.length
                        ? pairCountChoice >= effectiveCards.length
                        : pairCountChoice === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        tabIndex={isActive ? 0 : -1}
                        className={`lobby-pair-pill ${isActive ? 'active' : ''}`}
                        onClick={() => setPairCountChoice(opt.value)}
                        onKeyDown={(e) => handleRadioKeyDown(e, idx)}
                      >
                        {opt.label}
                      </button>
                    );
                  });
                })()}
              </div>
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

          <div className="resume-actions" style={{ marginTop: 24, width: '100%' }}>
            <button
              type="button"
              className="btn btn-primary btn-lg match-start-btn"
              onClick={handleStartGame}
              style={{ width: '100%', maxWidth: 360, justifyContent: 'center' }}
            >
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
            <div className="match-new-record-tag" style={{ margin: '14px auto 16px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 16 }}>👑</span>
              <span>KỶ LỤC MỚI ĐÃ ĐƯỢC THIẾT LẬP!</span>
            </div>
          )}

          <h2 className="resume-title" style={{ marginTop: 8 }}>
            {remainingCount > 0 ? `Xong ván ${roundIndex + 1}/${totalRounds}!` : 'Tuyệt đỉnh! Bạn đã hoàn thành xuất sắc!'}
          </h2>

          <div className="match-final-time-box">
            <span className="time-label">Thời gian hoàn thành:</span>
            <span className="time-val">{formatTime(finalTime)}</span>
          </div>

          <p className="resume-desc" style={{ marginTop: 12 }}>
            Kỷ lục tốt nhất hiện tại: <strong>{formatTime(isNewRecord ? finalTime : (highScore || finalTime))}</strong>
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
            className="game-exit-btn"
            onClick={onBackToLearn}
            title="Dừng trận và quay lại Flashcard"
          >
            <ArrowLeft size={16} />
            <span>Thoát</span>
          </button>
        </div>

        {/* Isolated 200ms Live Timer Badge (prevents grid re-renders) */}
        <MatchTimer
          timerActive={timerActive}
          startTimeRef={startTimeRef}
          penaltyOffsetRef={penaltyOffsetRef}
          penaltyFlash={penaltyFlash}
          penaltyTick={penaltyTick}
          roundKey={roundKey}
        />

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
              tabIndex={isMatched ? -1 : 0}
              role="button"
              aria-disabled={isMatched ? 'true' : undefined}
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
      <div className="match-keyboard-hint" style={{ textAlign: 'center', marginTop: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
        ⌨️ Mẹo: Sử dụng phím{' '}
        <kbd style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>Tab</kbd>{' '}
        để di chuyển giữa các thẻ và{' '}
        <kbd style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>Enter</kbd>{' '}
        /{' '}
        <kbd style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>Space</kbd>{' '}
        để chọn ghép đôi.
      </div>
    </div>
  );
}
