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
          <div className="card-header-bar" style={{ justifyContent: 'space-between', display: 'flex', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {currentCard?.originSetTitle && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: '#7282ff',
                    background: 'rgba(66, 85, 255, 0.12)',
                    padding: '2px 8px',
                    borderRadius: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  📚 {currentCard?.originSetTitle}
                </span>
              )}
            </div>
            <div
              style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              {/* Only show audio button on English face */}
              {!isDefinitionFirst && (
                <button
                  type="button"
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard?.term, e)}
                  onTouchStart={(e) => e.stopPropagation()}
                  title="Nghe phát âm (S)"
                >
                  <Volume2 size={22} />
                </button>
              )}

              <button
                type="button"
                className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
                onClick={(e) => handleToggleCardStar(currentCard?.id, e)}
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
                  <div className="card-example-box" style={{ marginTop: 14 }}>
                    <div className="example-en">
                      <span>"{currentCard.example}"</span>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ padding: 10, width: 44, height: 44, minWidth: 44, minHeight: 44, borderRadius: '50%', color: '#7282ff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        onClick={(e) => handleSpeak(currentCard.example, e)}
                        onTouchStart={(e) => e.stopPropagation()}
                        title="Nghe ví dụ (E)"
                      >
                        <Volume2 size={16} />
                      </button>
                    </div>
                    {currentCard.example_vi ? (
                      <div className="example-vi" style={{ marginTop: 4, color: '#939bb4', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                        {currentCard.example_vi}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-translate-example"
                        style={{ marginTop: 4, alignSelf: 'flex-start' }}
                        onClick={(e) => handleTranslateCardExample(currentCard, e, currentCard.example)}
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
                  <div className="card-example-box" style={{ marginTop: 14 }}>
                    <div className="example-en">
                      <span>"{effectiveExample}"</span>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ padding: 10, width: 44, height: 44, minWidth: 44, minHeight: 44, borderRadius: '50%', color: '#7282ff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        onClick={(e) => handleSpeak(effectiveExample, e)}
                        onTouchStart={(e) => e.stopPropagation()}
                        title="Nghe ví dụ (E)"
                      >
                        <Volume2 size={16} />
                      </button>
                    </div>
                    {effectiveExampleVi ? (
                      <div className="example-vi" style={{ marginTop: 4, color: 'var(--text-secondary, #939bb4)', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                        <strong style={{ fontStyle: 'normal', color: 'var(--text-secondary)' }}>Dịch: </strong>
                        {effectiveExampleVi}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-translate-example"
                        style={{ marginTop: 4, alignSelf: 'flex-start' }}
                        onClick={(e) => handleTranslateCardExample(currentCard, e, effectiveExample)}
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
                )}
              </div>
            )}
          </div>
        </div>

        {/* FACE 2: BACK */}
        <div className="card-face card-back" aria-hidden={isFlipped ? "false" : "true"}>
          <div className="card-header-bar" style={{ justifyContent: 'space-between', display: 'flex', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {currentCard.originSetTitle && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: '#7282ff',
                    background: 'rgba(66, 85, 255, 0.12)',
                    padding: '2px 8px',
                    borderRadius: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  📚 {currentCard.originSetTitle}
                </span>
              )}
            </div>
            <div
              style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              {/* Audio button available on both card faces */}
              <button
                type="button"
                className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                onTouchStart={(e) => e.stopPropagation()}
                title="Nghe phát âm (S)"
              >
                <Volume2 size={22} />
              </button>

              <button
                type="button"
                className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
                onClick={(e) => handleToggleCardStar(currentCard.id, e)}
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

                {effectiveExample && (
                  <div className="card-example-box" style={{ marginTop: 12 }}>
                    <div className="example-en">
                      <span>"{effectiveExample}"</span>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ padding: 10, width: 44, height: 44, minWidth: 44, minHeight: 44, borderRadius: '50%', color: '#7282ff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        onClick={(e) => handleSpeak(effectiveExample, e)}
                        onTouchStart={(e) => e.stopPropagation()}
                        title="Nghe ví dụ (E)"
                      >
                        <Volume2 size={16} />
                      </button>
                    </div>
                    {effectiveExampleVi ? (
                      <div className="example-vi" style={{ marginTop: 4, color: 'var(--text-secondary, #939bb4)', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                        <strong style={{ fontStyle: 'normal', color: 'var(--text-secondary)' }}>Dịch: </strong>
                        {effectiveExampleVi}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-translate-example"
                        style={{ marginTop: 4, alignSelf: 'flex-start' }}
                        onClick={(e) => handleTranslateCardExample(currentCard, e, effectiveExample)}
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
                )}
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
                {/* C12: English word and IPA hint on back to help mnemonic linkage */}
                <div className="card-back-headword-hint" style={{ marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: 0.7 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)' }}>{effectiveWord}</span>
                  {effectivePos && <span style={{ fontSize: 11, color: '#7282ff', fontWeight: 600 }}>({effectivePos.tag})</span>}
                  {displayIpa && <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontFamily: 'monospace' }}>{displayIpa}</span>}
                </div>
                <div className="card-def-text">{currentCard.definition}</div>
                {effectiveExample && (
                  <div className="card-example-box" style={{ marginTop: 12 }}>
                    <div className="example-en">
                      <span>"{effectiveExample}"</span>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ padding: 10, width: 44, height: 44, minWidth: 44, minHeight: 44, borderRadius: '50%', color: '#7282ff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        onClick={(e) => handleSpeak(effectiveExample, e)}
                        onTouchStart={(e) => e.stopPropagation()}
                        title="Nghe ví dụ (E)"
                      >
                        <Volume2 size={16} />
                      </button>
                    </div>
                    {effectiveExampleVi ? (
                      <div className="example-vi" style={{ marginTop: 4, color: 'var(--text-secondary, #939bb4)', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                        <strong style={{ fontStyle: 'normal', color: 'var(--text-secondary)' }}>Dịch: </strong>
                        {effectiveExampleVi}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-translate-example"
                        style={{ marginTop: 4, alignSelf: 'flex-start' }}
                        onClick={(e) => handleTranslateCardExample(currentCard, e, effectiveExample)}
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
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(Card3DContainer);
