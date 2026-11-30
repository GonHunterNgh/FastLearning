import React, { memo } from 'react';
import { Volume2, Star, Pencil, Flag, Sparkles, Loader2, Languages } from 'lucide-react';

/**
 * Card3DContainer.jsx
 * 
 * Component chuyên trách hiệu ứng thẻ lật 3D CSS và hiển thị nội dung Front/Back.
 * Tách biệt khỏi LearnMode nguyên khối và memoize để ngăn chặn hiện tượng
 * re-render dây chuyền khi lật thẻ hoặc phát âm thanh.
 */
function Card3DContainer({
  currentCard,
  isFlipped,
  isDefinitionFirst,
  examplePlacement = 'back_only',
  cardPerspectiveBoxRef,
  cardInnerRef,
  isDragging,
  swipeDirection,
  handleCardClick,
  handleTouchStart,
  handleTouchEnd,
  handleSpeak,
  isPlayingAudio,
  isCurrentStarred,
  handleToggleCardStar,
  handleStartEditCard,
  handleOpenCardFeedback,
  parsedFront,
  effectiveWord,
  effectivePos,
  displayIpa,
  loadingIpaId,
  handleCreateIpa,
  effectiveExample,
  effectiveExampleVi,
  translatingCardId,
  handleTranslateCardExample,
}) {
  if (!currentCard || !currentCard.id) return null;

  const renderExampleUnit = (example, translation, includeTranslationLabel = false) => {
    if (!example) return null;

    return (
      <div className="card-example-box sentence-unit">
        <div className="example-en-row">
          <span className="example-en-text">"{example}"</span>
          <button
            type="button"
            className="btn btn-icon btn-example-audio"
            onClick={(e) => {
              e.stopPropagation();
              handleSpeak(example, e);
            }}
            onTouchStart={(e) => e.stopPropagation()}
            title="Nghe ví dụ (E)"
            aria-label="Nghe câu ví dụ"
          >
            <Volume2 size={16} />
          </button>
        </div>
        {translation ? (
          <div className="example-vi">
            {includeTranslationLabel && <strong>Dịch: </strong>}
            {translation}
          </div>
        ) : (
          <button
            type="button"
            className="btn-translate-example"
            onClick={(e) => {
              e.stopPropagation();
              handleTranslateCardExample(currentCard, e, example);
            }}
            onTouchStart={(e) => e.stopPropagation()}
            disabled={translatingCardId === currentCard.id}
            title="Dịch câu ví dụ sang tiếng Việt"
          >
            {translatingCardId === currentCard.id ? (
              <>
                <Loader2 size={12} className="spin-icon" />
                <span>Đang dịch...</span>
              </>
            ) : (
              <>
                <Languages size={12} />
                <span>Dịch ví dụ</span>
              </>
            )}
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      ref={cardPerspectiveBoxRef}
      className={`card-perspective-box ${isDragging ? 'is-dragging' : ''}`}
      onClick={handleCardClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      style={{ WebkitTapHighlightColor: 'transparent', outline: 'none' }}
    >
      <div
        ref={cardInnerRef}
        key={currentCard?.id || 'empty-card'}
        className={`flashcard-inner card-enter ${isFlipped ? 'is-flipped' : ''} ${isDragging ? 'is-dragging' : ''} ${swipeDirection ? `swipe-fly-${swipeDirection}` : ''}`}
        style={{
          WebkitTapHighlightColor: 'transparent',
          outline: 'none',
          transition: isDragging ? 'none' : undefined,
        }}
      >
        {/* FACE 1: FRONT */}
        <div className="card-face card-front" aria-hidden={isFlipped ? "true" : "false"}>
          <div className="card-header-bar">
            <span className="card-context-chip" title={isDefinitionFirst ? 'Mặt định nghĩa' : (effectivePos?.full || 'Từ vựng')}>
              {isDefinitionFirst ? 'Định nghĩa' : (effectivePos?.tag ? `(${effectivePos.tag})` : 'Từ vựng')}
            </span>
            <div
              className="card-header-actions"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              {/* Only show audio button on English face */}
              {!isDefinitionFirst && (
                <button
                  type="button"
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSpeak(parsedFront?.cleanWord || currentCard?.term, e);
                  }}
                  onTouchStart={(e) => e.stopPropagation()}
                  title="Nghe phát âm (S)"
                >
                  <Volume2 size={22} />
                </button>
              )}

              <button
                type="button"
                className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleCardStar(currentCard?.id, e);
                }}
                onTouchStart={(e) => e.stopPropagation()}
                style={{ minWidth: 44, minHeight: 44, width: 44, height: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                title={isCurrentStarred ? 'Bỏ sao (X)' : 'Đánh dấu sao (X)'}
              >
                <Star
                  size={22}
                  fill={isCurrentStarred ? '#ffcd1f' : 'none'}
                  color={isCurrentStarred ? '#ffcd1f' : 'currentColor'}
                />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost btn-card-edit-top"
                onClick={(e) => {
                  e.stopPropagation();
                  handleStartEditCard();
                }}
                onTouchStart={(e) => e.stopPropagation()}
                title="Sửa nhanh thẻ này"
              >
                <Pencil size={18} />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost btn-card-flag"
                onClick={handleOpenCardFeedback}
                onTouchStart={(e) => e.stopPropagation()}
                title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
              >
                <Flag size={18} />
              </button>
            </div>
          </div>

          <div className="card-center-content">
            {isDefinitionFirst ? (
              <div className="card-term-container" style={{ textAlign: 'center' }}>
                {currentCard.imageUrl && (
                  <div className="card-image-box">
                    <img
                      src={currentCard.imageUrl}
                      alt=""
                      className="card-image-media"
                      onError={(e) => {
                        e.target.style.display = 'none';
                      }}
                    />
                  </div>
                )}
                <div className="card-def-text" style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.4 }}>
                  {currentCard.definition}
                </div>
                {/* English example on front if present and enabled */}
                {examplePlacement === 'both' && currentCard.example && (
                  renderExampleUnit(currentCard.example, currentCard.example_vi)
                )}
              </div>
            ) : (
              <div className="card-term-container">
                <div className="card-main-word-row">
                  <span className="card-main-word">{effectiveWord}</span>
                  {effectivePos && (
                    <span className="pos-pill-badge" title={effectivePos.full}>
                      <span className="pos-tag">({effectivePos.tag})</span>
                      <span className="pos-label-vi">{effectivePos.label}</span>
                    </span>
                  )}
                </div>

                {displayIpa ? (
                  <div className="card-ipa-text">{displayIpa}</div>
                ) : (
                  <button
                    type="button"
                    className="btn-create-ipa"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCreateIpa(currentCard, e);
                    }}
                    onTouchStart={(e) => e.stopPropagation()}
                    disabled={loadingIpaId === currentCard.id}
                    title="Tạo cách đọc"
                  >
                    <Sparkles size={14} />
                    <span>{loadingIpaId === currentCard.id ? 'Đang tạo...' : 'Thêm cách đọc'}</span>
                  </button>
                )}

                {/* English example on front if present and enabled */}
                {examplePlacement === 'both' && effectiveExample && (
                  renderExampleUnit(effectiveExample, effectiveExampleVi, true)
                )}
              </div>
            )}
          </div>
          <div className="card-footer-hint">Chạm để lật</div>
        </div>

        {/* FACE 2: BACK */}
        <div className="card-face card-back" aria-hidden={isFlipped ? "false" : "true"}>
          <div className="card-header-bar">
            <span className="card-context-chip" title={isDefinitionFirst ? (effectivePos?.full || 'Từ vựng') : 'Mặt định nghĩa'}>
              {isDefinitionFirst ? (effectivePos?.tag ? `(${effectivePos.tag})` : 'Từ vựng') : 'Định nghĩa'}
            </span>
            <div
              className="card-header-actions"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              {/* Audio button available on both card faces */}
              <button
                type="button"
                className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSpeak(parsedFront?.cleanWord || currentCard.term, e);
                }}
                onTouchStart={(e) => e.stopPropagation()}
                title="Nghe phát âm (S)"
              >
                <Volume2 size={22} />
              </button>

              <button
                type="button"
                className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleCardStar(currentCard.id, e);
                }}
                onTouchStart={(e) => e.stopPropagation()}
                title={isCurrentStarred ? 'Bỏ sao (X)' : 'Đánh dấu sao (X)'}
              >
                <Star
                  size={22}
                  fill={isCurrentStarred ? '#ffcd1f' : 'none'}
                  color={isCurrentStarred ? '#ffcd1f' : 'currentColor'}
                />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost btn-card-edit-top"
                onClick={(e) => {
                  e.stopPropagation();
                  handleStartEditCard();
                }}
                onTouchStart={(e) => e.stopPropagation()}
                title="Sửa nhanh thẻ này"
              >
                <Pencil size={18} />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost btn-card-flag"
                onClick={handleOpenCardFeedback}
                onTouchStart={(e) => e.stopPropagation()}
                title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
              >
                <Flag size={18} />
              </button>
            </div>
          </div>

          <div className="card-center-content">
            {isDefinitionFirst ? (
              <div className="card-term-container">
                <div className="card-main-word-row">
                  <span className="card-main-word">{effectiveWord}</span>
                  {effectivePos && (
                    <span className="pos-pill-badge" title={effectivePos.full}>
                      <span className="pos-tag">({effectivePos.tag})</span>
                      <span className="pos-label-vi">{effectivePos.label}</span>
                    </span>
                  )}
                </div>

                {displayIpa && <div className="card-ipa-text">{displayIpa}</div>}

                {effectiveExample && renderExampleUnit(effectiveExample, effectiveExampleVi, true)}
              </div>
            ) : (
              <>
                {currentCard.imageUrl && (
                  <div className="card-image-box" style={{ marginBottom: 12 }}>
                    <img
                      src={currentCard.imageUrl}
                      alt=""
                      className="card-image-media"
                      onError={(e) => {
                        e.target.style.display = 'none';
                      }}
                    />
                  </div>
                )}
                {/* C12: English word hint on back to help mnemonic linkage (IPA only on front) */}
                <div className="card-back-headword-hint" style={{ marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: 0.7 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)' }}>{effectiveWord}</span>
                  {effectivePos && <span style={{ fontSize: 11, color: 'var(--accent-blue)', fontWeight: 600 }}>({effectivePos.tag})</span>}
                </div>
                <div className="card-def-text">{currentCard.definition}</div>
                {effectiveExample && renderExampleUnit(effectiveExample, effectiveExampleVi, true)}
              </>
            )}
          </div>
          <div className="card-footer-hint">Chạm để lật</div>
        </div>
      </div>
    </div>
  );
}

export default memo(Card3DContainer);
