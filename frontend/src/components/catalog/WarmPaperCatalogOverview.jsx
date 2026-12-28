import React, { useMemo } from 'react';
import { buildLearningRoadmap, pickRecommendedSets } from '../../services/learningRoadmap';

function DeckIllustration({ kind }) {
  switch (kind) {
    case 'personal':
      return (
        <svg viewBox="0 0 64 64" width="68" height="68" aria-hidden="true">
          <rect x="12" y="10" width="34" height="44" rx="5" fill="#8b7be8" />
          <rect x="16" y="10" width="30" height="44" rx="4" fill="#a294f2" />
          <rect x="33" y="6" width="6" height="14" rx="1.5" fill="#eab354" />
          <path d="M24 26h14M24 32h10" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
          <polygon points="27,40 28.5,43 32,43.4 29.5,45.6 30.2,49 27,47.3 23.8,49 24.5,45.6 22,43.4 25.5,43" fill="#f7d060" />
          <path d="M44 48l10-10 4 4-10 10-5 1z" fill="#e5b887" />
          <path d="M54 38l2.5-2.5a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L58 42z" fill="#e28799" />
        </svg>
      );
    case 'core3000':
      return (
        <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
          <rect x="14" y="10" width="34" height="44" rx="5" fill="#639a82" />
          <rect x="18" y="10" width="30" height="44" rx="4" fill="#7cb39b" />
          <rect x="23" y="21" width="20" height="14" rx="3" fill="#edf6f1" />
          <text x="33" y="31" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#356651">3000</text>
          <rect x="46" y="18" width="4" height="6" rx="1" fill="#eab354" />
          <rect x="46" y="27" width="4" height="6" rx="1" fill="#8b7be8" />
        </svg>
      );
    case 'advanced':
      return (
        <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
          <rect x="9" y="14" width="20" height="38" rx="4" transform="rotate(-8 19 33)" fill="#9f90ec" />
          <rect x="28" y="12" width="26" height="40" rx="4" fill="#d99058" />
          <rect x="33" y="22" width="16" height="12" rx="2.5" fill="#fdf3e7" />
          <text x="41" y="30.5" textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#8f4e21">C1</text>
          <polygon points="52,8 54,13 59,13.5 55.2,17 56.4,22 52,19.3 47.6,22 48.8,17 45,13.5 50,13" fill="#eab354" />
        </svg>
      );
    case 'travel_transport':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <rect x="20" y="12" width="16" height="6" rx="3" fill="none" stroke="#64748b" strokeWidth="3" />
          <rect x="12" y="17" width="32" height="27" rx="6" fill="#5e87d6" />
          <rect x="21" y="17" width="4" height="27" fill="#3e64b0" />
          <rect x="31" y="17" width="4" height="27" fill="#3e64b0" />
          <circle cx="17" cy="46" r="2.5" fill="#475569" />
          <circle cx="39" cy="46" r="2.5" fill="#475569" />
        </svg>
      );
    case 'work_office':
    case 'shopping_money':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <rect x="20" y="12" width="16" height="6" rx="2.5" fill="none" stroke="#8a4b2a" strokeWidth="3" />
          <rect x="10" y="18" width="36" height="26" rx="5" fill="#b45b33" />
          <path d="M10 28h36" stroke="#8a4b2a" strokeWidth="2.5" />
          <rect x="25" y="25" width="6" height="6" rx="1.5" fill="#f3c766" />
        </svg>
      );
    case 'daily_life':
    case 'time_numbers':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <circle cx="28" cy="30" r="15" fill="#e58c73" />
          <circle cx="28" cy="30" r="11.5" fill="#fffaf0" />
          <path d="M28 22v8l5 3" stroke="#334155" strokeWidth="2.6" strokeLinecap="round" fill="none" />
          <circle cx="17" cy="17" r="4" fill="#d97757" />
          <circle cx="39" cy="17" r="4" fill="#d97757" />
        </svg>
      );
    case 'tech_media':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <rect x="10" y="13" width="36" height="24" rx="4" fill="#4f6bb8" />
          <rect x="14" y="17" width="28" height="16" rx="2" fill="#2c3e75" />
          <path d="M18 22h10M18 26h16M18 30h8" stroke="#93c5fd" strokeWidth="2" strokeLinecap="round" />
          <rect x="6" y="38" width="44" height="5" rx="2.5" fill="#94a3b8" />
        </svg>
      );
    case 'health_body':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <rect x="21" y="11" width="14" height="6" rx="2.5" fill="none" stroke="#3b7a57" strokeWidth="3" />
          <rect x="11" y="17" width="34" height="27" rx="5" fill="#5aa87d" />
          <path d="M28 24v13M21.5 30.5h13" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
    case 'food_dining':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <path d="M11 28h34a17 17 0 0 1-34 0z" fill="#c97b3e" />
          <rect x="10" y="25" width="36" height="4" rx="2" fill="#e5a96b" />
          <path d="M30 14l14-4M32 19l13-3" stroke="#8c5a2b" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'school_learning':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <polygon points="28,11 48,20 28,29 8,20" fill="#6d59c9" />
          <path d="M16 24v10c0 4 5.4 7 12 7s12-3 12-7V24" fill="#8b7be8" />
          <path d="M44 22v12" stroke="#eab354" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="44" cy="35" r="2.5" fill="#eab354" />
        </svg>
      );
    case 'nature_weather':
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <circle cx="28" cy="28" r="16" fill="#7bb6d9" />
          <path d="M20 20c5-3 12-2 14 4-4 3-9 2-11 7-4-2-6-7-3-11z" fill="#63a877" />
          <path d="M32 34c5-4 10-3 11 2-3 5-8 6-12 3z" fill="#4f9463" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
          <rect x="13" y="11" width="30" height="34" rx="5" fill="#94a3b8" />
          <rect x="17" y="15" width="22" height="26" rx="3" fill="#f8fafc" />
          <path d="M22 23h12M22 29h9M22 35h11" stroke="#475569" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
  }
}

export default function WarmPaperCatalogOverview({
  sets = [],
  allCatalogSets = [],
  essentialTopics = [],
  learningProfile = null,
  onOpenOnboardingGuide,
  onPreviewSet,
  onCreateSet,
  onOpenMySets,
  onSelectTrack,
  onOpenTopicView,
}) {
  const roadmap = useMemo(() => buildLearningRoadmap(learningProfile), [learningProfile]);
  const recommendedSets = useMemo(
    () => pickRecommendedSets(roadmap, allCatalogSets, 3),
    [roadmap, allCatalogSets]
  );
  const personalStats = useMemo(() => {
    let totalWords = 0;
    let learnedWords = 0;
    for (const s of sets || []) {
      const cards = Array.isArray(s?.cards) ? s.cards : [];
      totalWords += cards.length;
      for (const c of cards) {
        if ((c?.srs?.stage ?? 0) > 0) learnedWords += 1;
      }
    }
    const pct = totalWords > 0 ? Math.round((learnedWords / totalWords) * 100) : 0;
    return { totalWords, learnedWords, pct };
  }, [sets]);

  const featuredStats = useMemo(() => {
    const agg = (trackIds) => {
      const matching = (allCatalogSets || []).filter((s) => trackIds.includes(s.track));
      const totalWords = matching.reduce((sum, s) => sum + Number(s.lemmaCount || 0), 0);
      const learnedWords = matching.reduce((sum, s) => sum + Number(s.learnedCount || 0), 0);
      const pct = totalWords > 0 ? Math.round((learnedWords / totalWords) * 100) : 0;
      return { totalWords, learnedWords, pct, setCount: matching.length };
    };
    return {
      core3000: agg(['essential_3000']),
      advanced: agg(['academic_nawl', 'toeic_core']),
    };
  }, [allCatalogSets]);

  const featuredTopics = useMemo(() => {
    const order = [
      'travel_transport',
      'work_office',
      'daily_life',
      'tech_media',
      'health_body',
      'food_dining',
      'school_learning',
      'nature_weather',
    ];
    const byId = new Map((essentialTopics || []).map((t) => [t.id, t]));
    const picked = order.map((id) => byId.get(id)).filter(Boolean);
    if (picked.length > 0) return picked;
    return (essentialTopics || []).slice(0, 8);
  }, [essentialTopics]);

  const totalCollections = 2 + featuredTopics.length + 1;

  return (
    <section className="qf-catalog-shell" aria-label="Bộ từ vựng đề xuất">
      {/* Personalized Study Roadmap & Recommended Decks */}
      {roadmap ? (
        <div className="qf-roadmap-banner" aria-label="Lộ trình học đề xuất theo mục tiêu">
          <div className="qf-roadmap-banner-top">
            <div>
              <div className="qf-roadmap-banner-kicker">
                {roadmap.goal.icon} Lộ trình {roadmap.goal.label} của bạn
              </div>
              <h2 className="qf-roadmap-banner-title">
                {roadmap.currentLabel} → {roadmap.targetLabel}
              </h2>
              <p className="qf-roadmap-banner-sub">
                Các bộ từ được sắp xếp đúng theo trình độ hiện tại và mục tiêu bạn đã chọn.
              </p>
            </div>
            <div className="qf-roadmap-banner-actions">
              {typeof onOpenOnboardingGuide === 'function' && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onOpenOnboardingGuide('tour')}
                  >
                    Xem HDSD
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onOpenOnboardingGuide('goal')}
                  >
                    Đổi mục tiêu
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="qf-roadmap-cards">
            {(recommendedSets.length > 0 ? recommendedSets : roadmap.phases).map((item, idx) => {
              const isConcreteSet = Boolean(item.id && item.track && typeof item.title === 'string' && item.recommendStep);
              if (isConcreteSet) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="qf-roadmap-rec-card"
                    onClick={() => (onPreviewSet ? onPreviewSet(item) : onSelectTrack?.(item.track))}
                  >
                    <div>
                      <div className="qf-roadmap-rec-top">
                        <span className="qf-roadmap-rec-badge">Bước {item.recommendStep} · {item.recommendTag}</span>
                        <span className="qf-roadmap-rec-cefr">{item.lemmaCount || 0} từ</span>
                      </div>
                      <h3 className="qf-roadmap-rec-title" style={{ marginTop: 6 }}>{item.title}</h3>
                      <p className="qf-roadmap-rec-reason">{item.recommendReason}</p>
                    </div>
                    <span className="qf-roadmap-rec-cta">Mở bộ từ đề xuất →</span>
                  </button>
                );
              }
              return (
                <button
                  key={item.trackId || idx}
                  type="button"
                  className="qf-roadmap-rec-card"
                  onClick={() => onSelectTrack && onSelectTrack(item.trackId)}
                >
                  <div>
                    <div className="qf-roadmap-rec-top">
                      <span className="qf-roadmap-rec-badge">Bước {item.step} · {item.tag}</span>
                      <span className="qf-roadmap-rec-cefr">{item.track?.badge}</span>
                    </div>
                    <h3 className="qf-roadmap-rec-title" style={{ marginTop: 6 }}>{item.track?.title}</h3>
                    <p className="qf-roadmap-rec-reason">{item.reason}</p>
                  </div>
                  <span className="qf-roadmap-rec-cta">Xem lộ trình →</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        typeof onOpenOnboardingGuide === 'function' && (
          <div className="qf-roadmap-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div className="qf-roadmap-banner-kicker">🎯 Cá nhân hóa lộ trình học</div>
              <h2 className="qf-roadmap-banner-title" style={{ fontSize: 15.5 }}>
                Chọn mục tiêu IELTS, TOEIC hoặc Giao tiếp để nhận bộ từ đề xuất
              </h2>
            </div>
            <div className="qf-roadmap-banner-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenOnboardingGuide('goal')}>
                Thiết lập mục tiêu &amp; Xem HDSD
              </button>
            </div>
          </div>
        )
      )}

      <div className="qf-catalog-header">
        <h2 className="qf-catalog-title">Bộ từ vựng đề xuất</h2>
        <span className="qf-catalog-count">{totalCollections} bộ</span>
      </div>

      {/* Hero Card: Bộ từ vựng của bạn */}
      <div className="qf-hero-deck">
        <div className="qf-hero-deck-top">
          <div>
            <h3 className="qf-hero-deck-title">Bộ từ vựng của bạn</h3>
            <p className="qf-hero-deck-sub">Từ bạn lưu khi học và từ bạn tự tạo.</p>
            <div className="qf-hero-stat-row">
              <span className="qf-hero-stat-num">{personalStats.totalWords.toLocaleString('vi-VN')}</span>
              <span className="qf-hero-stat-label">
                từ · {personalStats.learnedWords.toLocaleString('vi-VN')} đã học
              </span>
            </div>
          </div>
          <div className="qf-deck-art">
            <DeckIllustration kind="personal" />
          </div>
        </div>

        <div className="qf-deck-progress" aria-hidden="true">
          <div className="qf-deck-progress-fill" style={{ width: `${Math.max(personalStats.pct, personalStats.totalWords > 0 ? 3 : 2)}%` }} />
        </div>

        <div className="qf-hero-deck-foot">
          <button type="button" data-tour="create-set" className="qf-hero-create-btn" onClick={onCreateSet}>
            + Tạo từ vựng
          </button>
          <button type="button" className="qf-hero-open-link" onClick={onOpenMySets}>
            Mở bộ từ →
          </button>
        </div>
      </div>

      {/* Featured 2-Column Large Decks (Trademark-free canonical names) */}
      <div className="qf-featured-grid">
        <button
          type="button"
          className="qf-featured-card"
          onClick={() => onSelectTrack && onSelectTrack('essential_3000')}
        >
          <div className="qf-featured-top">
            <div>
              <h3 className="qf-featured-title">3000 Từ Thiết Yếu</h3>
              <p className="qf-featured-desc">
                Từ gặp nhiều nhất khi đọc và nghe, nên học trước.
              </p>
            </div>
            <div className="qf-deck-art">
              <DeckIllustration kind="core3000" />
            </div>
          </div>
          <div>
            <div className="qf-featured-meta">
              <span className="qf-featured-count">
                {(featuredStats.core3000.totalWords || 2809).toLocaleString('vi-VN')}{' '}
                <small>từ{featuredStats.core3000.pct > 0 ? ` · ${featuredStats.core3000.pct}%` : ''}</small>
              </span>
              <span className="qf-cefr-chip">A1-B2</span>
            </div>
            <div className="qf-deck-progress" style={{ marginTop: 10 }} aria-hidden="true">
              <div className="qf-deck-progress-fill" style={{ width: `${Math.max(featuredStats.core3000.pct, 2)}%` }} />
            </div>
          </div>
        </button>

        <button
          type="button"
          className="qf-featured-card"
          onClick={() => onSelectTrack && onSelectTrack('advanced_group')}
        >
          <div className="qf-featured-top">
            <div>
              <h3 className="qf-featured-title">IELTS &amp; TOEIC Nâng Cao</h3>
              <p className="qf-featured-desc">
                Từ mở rộng sau bộ 3000, cho bài đọc và bài viết khó hơn.
              </p>
            </div>
            <div className="qf-deck-art">
              <DeckIllustration kind="advanced" />
            </div>
          </div>
          <div>
            <div className="qf-featured-meta">
              <span className="qf-featured-count">
                {(featuredStats.advanced.totalWords || 2163).toLocaleString('vi-VN')}{' '}
                <small>từ{featuredStats.advanced.pct > 0 ? ` · ${featuredStats.advanced.pct}%` : ''}</small>
              </span>
              <span className="qf-cefr-chip">B2-C1</span>
            </div>
            <div className="qf-deck-progress" style={{ marginTop: 10 }} aria-hidden="true">
              <div className="qf-deck-progress-fill" style={{ width: `${Math.max(featuredStats.advanced.pct, 2)}%` }} />
            </div>
          </div>
        </button>
      </div>

      {/* Topic 2-Column Compact Grid */}
      {featuredTopics.length > 0 && (
        <div className="qf-topic-grid">
          {featuredTopics.map((tp) => {
            const count = Number(tp.lemmaCount || 0);
            const learned = Number(tp.learnedCount || 0);
            const pct = count > 0 ? Math.round((learned / count) * 100) : 0;
            return (
              <button
                key={tp.id}
                type="button"
                className="qf-topic-card"
                onClick={() => onOpenTopicView && onOpenTopicView(tp)}
              >
                <div className="qf-topic-top">
                  <h3 className="qf-topic-title">{tp.label}</h3>
                  <div className="qf-deck-art">
                    <DeckIllustration kind={tp.id} />
                  </div>
                </div>
                <div className="qf-topic-meta">
                  <span className="qf-topic-meta-left">
                    <span className="qf-cefr-chip">A1-C1</span>
                    <span>{pct}%</span>
                  </span>
                  <span className="qf-topic-word-count">
                    {count > 0 ? `${count.toLocaleString('vi-VN')} từ` : 'Thiết yếu'}
                  </span>
                </div>
                <div className="qf-deck-progress" aria-hidden="true">
                  <div className="qf-deck-progress-fill" style={{ width: `${Math.max(pct, 2)}%` }} />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
