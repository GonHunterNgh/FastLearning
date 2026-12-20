import React, { memo, useMemo } from 'react';
import { Volume2, Star, Pencil, Flag, Sparkles, Loader2, Languages } from 'lucide-react';
import { resolveCardMeanings } from '../services/cardMeaningResolver';
import { highlightExample } from '../services/highlightExample';

const POS_VI_PILL_LABELS = {
  n: 'Danh từ',
  v: 'Động từ',
  adj: 'Tính từ',
  adv: 'Trạng từ',
  prep: 'Giới từ',
  conj: 'Liên từ',
  pron: 'Đại từ',
  det: 'Từ hạn định',
  art: 'Mạo từ',
  mod: 'Động từ khuyết thiếu',
  interj: 'Thán từ',
  phrase: 'Cụm từ',
  'phr v': 'Cụm động từ',
  idiom: 'Thành ngữ',
};

function getVietnamesePosPill(effectivePos) {
  if (!effectivePos) return '';
  if (effectivePos.label) {
    const lbl = String(effectivePos.label).trim();
    return lbl.charAt(0).toUpperCase() + lbl.slice(1);
  }
  const tag = String(effectivePos.tag || '').trim().toLowerCase();
  return POS_VI_PILL_LABELS[tag] || '';
}

/**
 * Card3DContainer.jsx — Warm Study Notebook Flashcard (2-sided Active Recall & 1-Glance Mode).
 *
 * Face 1 (Front): Clean active-recall cue (En->Vi: word + audio + POS pill + IPA;
 *   Vi->En: crisp short Vietnamese meaning + POS pill), or full unified card when isSingleGlance.
 * Face 2 (Back): Revealed answer matching the Warm Paper notebook hierarchy:
 *   headword + audio, POS pill + IPA, bold short Vietnamese MAIN meaning,
 *   dashed divider, compact VI & EN explanation pills, rounded example card
 *   with crisp underlined target word + VI translation, and footer controls.
 */
function Card3DContainer({
  currentCard,
  isFlipped,
  isSingleGlance = false,
  onToggleSingleGlance,
  isDefinitionFirst,
  pendingDirection,
  onToggleDirection,
  onFlipCard,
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
  const meanings = useMemo(() => resolveCardMeanings(currentCard), [currentCard]);
  const posPillLabel = useMemo(() => getVietnamesePosPill(effectivePos), [effectivePos]);
  const exampleSegments = useMemo(
    () => (effectiveExample ? highlightExample(effectiveExample, effectiveWord || currentCard?.term) : []),
    [effectiveExample, effectiveWord, currentCard?.term]
  );

  if (!currentCard || !currentCard.id) return null;

  const displayedDirection = pendingDirection || (isDefinitionFirst ? 'definition' : 'term');
  const isViToEn = displayedDirection === 'definition';
  const effectiveFlipped = isSingleGlance ? false : isFlipped;

  const renderTopActions = () => (
    <div
      className="qf-paper-topbar"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          handleToggleCardStar(currentCard?.id, e);
        }}
        onTouchStart={(e) => e.stopPropagation()}
        title={isCurrentStarred ? 'Bỏ sao (X)' : 'Đánh dấu sao (X)'}
        aria-label={isCurrentStarred ? 'Bỏ sao' : 'Đánh dấu sao'}
      >
        <Star
          size={19}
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
        aria-label="Sửa nhanh thẻ này"
      >
        <Pencil size={17} />
      </button>

      <button
        type="button"
        className="btn btn-icon btn-ghost btn-card-flag"
        onClick={(e) => {
          e.stopPropagation();
          if (handleOpenCardFeedback) handleOpenCardFeedback(e);
        }}
        onTouchStart={(e) => e.stopPropagation()}
        title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
        aria-label="Báo lỗi thẻ này"
      >
        <Flag size={17} />
      </button>
    </div>
  );

  const renderExampleCard = (example, translation) => {
    if (!example) return null;
    const segs = example === effectiveExample ? exampleSegments : highlightExample(example, effectiveWord || currentCard?.term);

    return (
      <div className="qf-paper-example-card sentence-unit">
        <div className="qf-paper-example-top">
          <div className="qf-paper-example-en">
            {segs.map((seg, idx) =>
              seg.highlight ? (
                <span key={idx} className="qf-example-hl">
                  {seg.text}
                </span>
              ) : (
                <React.Fragment key={idx}>{seg.text}</React.Fragment>
              )
            )}
          </div>
          <button
            type="button"
            className="qf-paper-example-audio"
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
          <div className="qf-paper-example-vi">{translation}</div>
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

  const renderFooter = (flipLabel) => (
    <div
      className="qf-paper-footer"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div className="qf-paper-footer-left">
        <button
          type="button"
          className="qf-dir-toggle"
          aria-pressed={isViToEn}
          onClick={(e) => {
            e.stopPropagation();
            if (onToggleDirection) onToggleDirection();
          }}
          onTouchStart={(e) => e.stopPropagation()}
          title="Đổi chiều học cho thẻ tiếp theo"
        >
          <span className="qf-dir-switch" aria-hidden="true" />
          <span>{isViToEn ? 'Việt → Anh' : 'Anh → Việt'}</span>
        </button>

        {onToggleSingleGlance && (
          <button
            type="button"
            className={`qf-glance-toggle ${isSingleGlance ? 'is-active' : ''}`}
            aria-pressed={isSingleGlance}
            data-testid="toggle-single-glance"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSingleGlance();
            }}
            onTouchStart={(e) => e.stopPropagation()}
            title={isSingleGlance ? 'Chuyển về lật 2 mặt (V)' : 'Xem tất cả nghĩa và ví dụ trên 1 mặt (V)'}
          >
            <span>{isSingleGlance ? 'Lật 2 mặt' : 'Xem 1 mặt'}</span>
            <kbd className="qf-kbd-cap">V</kbd>
          </button>
        )}
      </div>

      {!isSingleGlance && (
        <button
          type="button"
          className="qf-paper-flip-btn"
          onClick={(e) => {
            e.stopPropagation();
            if (onFlipCard) onFlipCard();
            else if (handleCardClick) handleCardClick();
          }}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <span>{flipLabel}</span>
          <kbd className="qf-kbd-cap">Space</kbd>
        </button>
      )}
    </div>
  );

  const renderHeadwordAndMeta = (showCreateIpaBtn = false) => (
    <>
      <div className="qf-paper-word-row">
        <span className="qf-paper-headword">{effectiveWord}</span>
        <button
          type="button"
          className={`qf-paper-speak-btn btn-audio ${isPlayingAudio ? 'playing' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            handleSpeak(parsedFront?.cleanWord || currentCard?.term, e, {
              preferHumanWord: true,
              ipa: displayIpa || '',
              pos: effectivePos?.tag || '',
            });
          }}
          onTouchStart={(e) => e.stopPropagation()}
          title="Nghe phát âm (S)"
          aria-label="Nghe phát âm"
        >
          <Volume2 size={22} />
        </button>
      </div>

      {(posPillLabel || displayIpa || showCreateIpaBtn) && (
        <div className="qf-paper-meta-row">
          {posPillLabel && (
            <span className="qf-pos-pill" title={effectivePos?.full || posPillLabel}>
              {posPillLabel}
            </span>
          )}
          {displayIpa ? (
            <span className="qf-paper-ipa">{displayIpa}</span>
          ) : (
            showCreateIpaBtn && (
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
            )
          )}
        </div>
      )}
    </>
  );

  const backCollocations = useMemo(
    () => (Array.isArray(currentCard?.collocations) ? currentCard.collocations.filter(Boolean).slice(0, 4) : []),
    [currentCard?.collocations]
  );
  const backWordFamily = useMemo(() => {
    const raw = Array.isArray(currentCard?.wordFamily)
      ? currentCard.wordFamily
      : Array.isArray(currentCard?.word_family)
        ? currentCard.word_family
        : [];
    return raw.filter(Boolean).slice(0, 5);
  }, [currentCard?.wordFamily, currentCard?.word_family]);
  const hasBackSecondary =
    meanings.showDetailVi ||
    meanings.showDetailEn ||
    Boolean(effectiveExample) ||
    backCollocations.length > 0 ||
    backWordFamily.length > 0;

  const renderRevealedBody = () => (
    <div className="card-center-content qf-paper-body qf-paper-body-back">
      {currentCard.imageUrl && (
        <div className="card-image-box" style={{ marginBottom: 4 }}>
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

      {renderHeadwordAndMeta(false)}

      <div
        className={`qf-paper-main-meaning ${meanings.isLongMainMeaning ? 'is-long-explanation' : ''}`}
        data-testid="card-main-meaning"
      >
        {meanings.mainMeaning || currentCard.definition}
      </div>

      {hasBackSecondary && <hr className="qf-paper-divider" />}

      {(meanings.showDetailVi || meanings.showDetailEn) && (
        <div className="qf-paper-details">
          {meanings.showDetailVi && (
            <div className="qf-paper-detail-row" data-testid="card-detail-vi">
              <span className="qf-lang-pill qf-lang-pill-vi">VI</span>
              <p className="qf-detail-text-vi">{meanings.detailVi}</p>
            </div>
          )}
          {meanings.showDetailEn && (
            <div className="qf-paper-detail-row" data-testid="card-detail-en">
              <span className="qf-lang-pill qf-lang-pill-en">EN</span>
              <p className="qf-detail-text-en">{meanings.detailEn}</p>
            </div>
          )}
        </div>
      )}

      {effectiveExample && renderExampleCard(effectiveExample, effectiveExampleVi)}

      {backCollocations.length > 0 && (
        <div
          className="qf-paper-collocations"
          data-testid="card-collocations"
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <span className="qf-collocations-label">Cụm từ:</span>
          <div className="qf-collocations-list">
            {backCollocations.map((col, idx) => (
              <span key={`${col}-${idx}`} className="qf-collocation-chip">
                {col}
              </span>
            ))}
          </div>
        </div>
      )}

      {backWordFamily.length > 0 && (
        <div
          className="qf-paper-collocations"
          data-testid="card-word-family"
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <span className="qf-collocations-label">Họ từ:</span>
          <div className="qf-collocations-list">
            {backWordFamily.map((wf, idx) => (
              <span key={`${wf}-${idx}`} className="qf-collocation-chip">
                {wf}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={cardPerspectiveBoxRef}
      className={`card-perspective-box ${isFlipped ? 'is-flipped' : ''} ${isDragging ? 'is-dragging' : ''} ${isSingleGlance ? 'is-single-glance' : ''}`}
      onClick={handleCardClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      style={{ WebkitTapHighlightColor: 'transparent', outline: 'none' }}
    >
      <div
        ref={cardInnerRef}
        key={currentCard?.id ? `${currentCard?.originSetId || ''}:${currentCard.id}` : 'empty-card'}
        className={`flashcard-inner card-enter ${effectiveFlipped ? 'is-flipped' : ''} ${isDragging ? 'is-dragging' : ''} ${swipeDirection ? `swipe-fly-${swipeDirection}` : ''}`}
        style={{
          WebkitTapHighlightColor: 'transparent',
          outline: 'none',
          transition: isDragging ? 'none' : undefined,
        }}
      >
        {/* FACE 1: FRONT (Active-Recall Prompt, or Full Unified Study Card in 1-Glance Mode) */}
        <div className="card-face card-front qf-paper-card" aria-hidden={effectiveFlipped ? 'true' : 'false'}>
          {renderTopActions()}

          {isSingleGlance ? (
            renderRevealedBody()
          ) : (
            <div className="card-center-content qf-paper-body qf-paper-body-front">
              {isDefinitionFirst ? (
                <>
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
                  {posPillLabel && (
                    <span className="qf-pos-pill" title={effectivePos?.full || posPillLabel}>
                      {posPillLabel}
                    </span>
                  )}
                  <div className={`qf-paper-main-meaning ${meanings.isLongMainMeaning ? 'is-long-explanation' : ''}`}>
                    {meanings.mainMeaning || currentCard.definition}
                  </div>
                </>
              ) : (
                <>
                  {renderHeadwordAndMeta(true)}
                  {examplePlacement === 'both' && effectiveExample && renderExampleCard(effectiveExample, effectiveExampleVi)}
                </>
              )}
            </div>
          )}

          {renderFooter('Lật thẻ')}
        </div>

        {/* FACE 2: BACK (Revealed Answer — Warm Paper Study Notebook) */}
        {!isSingleGlance && (
          <div className="card-face card-back qf-paper-card" aria-hidden={effectiveFlipped ? 'false' : 'true'}>
            {renderTopActions()}

            <div className="qf-paper-body-back-wrap">
              {renderRevealedBody()}
            </div>

            {renderFooter('Lật lại thẻ')}
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(Card3DContainer);
