import React from 'react';
import { X, Volume2, Lock } from 'lucide-react';
import { audioEngine } from '../../services/audioEngine';
import { resolveCardMeanings } from '../../services/cardMeaningResolver';

export default function CatalogPreviewModal({
  setDetail,
  isLoading,
  isGuest,
  isForking = false,
  onClose,
  onStartStudy,
  onForkSet,
  onRequireAuth,
}) {
  if (!setDetail && !isLoading) return null;

  const cards = Array.isArray(setDetail?.cards) ? setDetail.cards : [];
  const totalCards = setDetail?.totalCards ?? cards.length;
  const isPreview = Boolean(isGuest || setDetail?.isPreview);

  const handleSpeak = (e, word) => {
    e.stopPropagation();
    if (!word) return;
    try {
      audioEngine.play(word, { preferHumanWord: true });
    } catch {}
  };

  return (
    <div className="modal-overlay catalog-preview-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label={setDetail?.title || 'Xem trước bộ từ'}>
      <div className="modal-content catalog-preview-modal" onClick={(e) => e.stopPropagation()}>
        <div className="catalog-preview-header">
          <div>
            <h2 className="catalog-preview-title">{setDetail?.title || 'Đang tải bộ từ...'}</h2>
            {setDetail?.description && (
              <p className="catalog-preview-desc">{setDetail.description}</p>
            )}
          </div>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        <div className="catalog-preview-body">
          {isLoading ? (
            <div className="catalog-empty-state">Đang tải danh sách thẻ...</div>
          ) : cards.length === 0 ? (
            <div className="catalog-empty-state">Bộ từ này hiện chưa có thẻ nào được xuất bản.</div>
          ) : (
            <>
              <div className="catalog-preview-list">
                {cards.map((card, idx) => {
                  const m = resolveCardMeanings(card);
                  return (
                  <div key={card.id || idx} className="catalog-preview-card-row">
                    <div className="catalog-preview-card-main">
                      <div className="catalog-preview-word-row">
                        <span className="catalog-preview-word">{card.word || card.term}</span>
                        {card.pos && <span className="catalog-pos-pill">{card.pos}</span>}
                        {card.cefr && <span className="catalog-cefr-pill">{card.cefr}</span>}
                        {card.ipa && <span className="catalog-ipa-text">{card.ipa}</span>}
                      </div>
                      <div className="catalog-preview-def">
                        {m.isLongMainMeaning ? (
                          <span style={{ fontWeight: 500 }}>{m.mainMeaning || card.definition}</span>
                        ) : (
                          <strong>{m.mainMeaning || card.definition}</strong>
                        )}
                        {m.showDetailVi && (
                          <div style={{ fontSize: 12.5, fontWeight: 400, color: 'var(--text-secondary)', marginTop: 2 }}>
                            {m.detailVi}
                          </div>
                        )}
                      </div>
                      {card.example && (
                        <div className="catalog-preview-example">
                          <span>{card.example}</span>
                          {card.example_vi && <span className="catalog-preview-example-vi">{card.example_vi}</span>}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      onClick={(e) => handleSpeak(e, card.word || card.term)}
                      onTouchStart={(e) => e.stopPropagation()}
                      aria-label={`Nghe phát âm ${card.word || card.term}`}
                    >
                      <Volume2 size={16} />
                    </button>
                  </div>
                  );
                })}
              </div>

              {isPreview && totalCards > cards.length && (
                <div className="catalog-guest-gate-box">
                  <Lock size={18} />
                  <div className="catalog-guest-gate-text">
                    <strong>Đang xem trước {cards.length}/{totalCards} thẻ</strong>
                    <span>Đăng nhập miễn phí để mở khóa trọn bộ {totalCards} từ, học bằng 4 chế độ và lưu tiến độ SRS xuyên bộ.</span>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={onRequireAuth}>
                    Đăng nhập để học
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {setDetail && !isLoading && (
          <div className="catalog-preview-footer">
            {!isPreview && !setDetail.isTopicView && onForkSet && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isForking}
                onClick={() => onForkSet(setDetail.id)}
              >
                {isForking ? 'Đang tạo bản sao...' : 'Tạo bản sao cá nhân'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={isForking}
              onClick={() => (isPreview ? onRequireAuth() : onStartStudy(setDetail))}
            >
              {isPreview ? 'Đăng nhập để học bộ này' : 'Học bộ này ngay'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
