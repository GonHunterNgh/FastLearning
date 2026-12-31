import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react';
import { Search, X, Library, BookOpen, BookA, PlusCircle } from 'lucide-react';
import WarmPaperCatalogOverview from './WarmPaperCatalogOverview';
import WorkspaceSidebar from './WorkspaceSidebar';
import historyAdapter, { parseLocationQuery } from '../../navigation/historyAdapter';
import {
  fetchLibraryManifest,
  fetchLibrarySetDetail,
  fetchLibraryTopicView,
  searchLibraryApi,
  enrollLibrarySet,
  unenrollLibrarySet,
  forkLibrarySet,
  getSavedHomeTab,
  saveHomeTab,
  getCachedLemmaProgressMap,
  getCachedLemmaStars,
  resolveLibrarySetForStudy,
} from '../../services/libraryStore';
import { toast } from '../../services/toast';

const LibraryHome = React.lazy(() => import('../LibraryHome'));
const CatalogPreviewModal = React.lazy(() => import('./CatalogPreviewModal'));
const AttributionPanel = React.lazy(() => import('./AttributionPanel'));
const DictionaryView = React.lazy(() => import('../DictionaryView'));
const FeedbackPage = React.lazy(() => import('../FeedbackPage'));

const CATALOG_PAGE_SIZE = 24;

function formatCatalogText(text) {
  return String(text || '').replace(/\s*—\s*/g, ' · ');
}

function WorkspaceFallback({ label = 'Đang tải...' }) {
  return (
    <div className="lazy-stage-fallback" role="status" aria-live="polite" aria-label={label}>
      <div className="lazy-stage-spinner" aria-hidden="true" />
      <span className="lazy-stage-label">{label}</span>
    </div>
  );
}

function resolveInitialSubView(userId) {
  const isGuest = userId === 'guest';
  const q = parseLocationQuery();
  const pathname = typeof window !== 'undefined' ? (window.location.pathname || '') : '';
  if (q.tab === 'catalog') return 'catalog';
  if ((q.tab === 'my-sets' || q.tab === 'my_sets') && !isGuest) return 'my_sets';
  if (q.tab === 'attribution') return 'attribution';
  if (q.tab === 'feedback') return 'feedback';
  if (q.tab === 'dictionary' || pathname === '/tu-dien' || pathname.startsWith('/tu-dien/')) {
    return 'dictionary';
  }
  if (!isGuest) {
    const saved = getSavedHomeTab(userId);
    if (saved === 'catalog' || saved === 'my_sets') return saved;
  }
  return 'catalog';
}

export default function CatalogWorkspace({
  currentUser,
  sets = [],
  folders = [],
  activeSetId,
  activeFolderId,
  onStartLibraryStudy,
  onForkLibrarySet,
  onOpenAuth,
  dictionaryJumpRequest = null,
  trackJumpRequest = null,
  folderJumpSeq = 0,
  feedbackJumpSeq = 0,
  isSidebarCollapsed = false,
  learningProfile = null,
  onOpenOnboardingGuide = null,
  ...libraryHomeProps
}) {
  const userId = String(currentUser?.id ?? 'guest');
  const isGuest = !currentUser;

  const [subView, setSubView] = useState(() => resolveInitialSubView(userId));
  const [manifest, setManifest] = useState(null);
  const [isManifestLoading, setIsManifestLoading] = useState(true);
  const [selectedTrack, setSelectedTrack] = useState(() => parseLocationQuery().track || 'all');
  const [essentialMode, setEssentialMode] = useState('sets'); // 'sets' | 'topics'
  const [selectedUnit, setSelectedUnit] = useState('all');
  const [selectedIeltsTopic, setSelectedIeltsTopic] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(CATALOG_PAGE_SIZE);
  const [lemmaHits, setLemmaHits] = useState([]);
  const searchSeqRef = useRef(0);

  const [previewDetail, setPreviewDetail] = useState(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const forkingSetIdsRef = useRef(new Set());
  const forkIdemKeyBySetRef = useRef(new Map());
  const [forkingSetIds, setForkingSetIds] = useState(() => new Set());

  const loadManifest = useCallback(async (force = false) => {
    setManifest((prev) => {
      if (!prev) setIsManifestLoading(true);
      return prev;
    });
    try {
      const data = await fetchLibraryManifest({ userId, forceRefresh: force });
      if (data) setManifest(data);
    } catch {
      // Offline or library not seeded yet -> render empty state gracefully
    } finally {
      setIsManifestLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadManifest(false);
  }, [loadManifest]);

  // Listen to browser Back/Forward for qfSubView sync
  useEffect(() => {
    return historyAdapter.subscribe((destState, _event, parsedQuery) => {
      if (destState && destState.qfView === 'library') {
        if (destState.qfSubView) {
          setSubView(destState.qfSubView);
        } else if (parsedQuery?.tab) {
          setSubView(parsedQuery.tab === 'my-sets' ? 'my_sets' : parsedQuery.tab);
        }
      }
    });
  }, []);

  // Jump directly into Dictionary or My Sets when triggered externally (e.g. Command Palette)
  useEffect(() => {
    if (dictionaryJumpRequest?.seq > 0 && dictionaryJumpRequest?.term) {
      setSubView('dictionary');
    }
  }, [dictionaryJumpRequest?.seq, dictionaryJumpRequest?.term]);

  useEffect(() => {
    if (folderJumpSeq > 0 && !isGuest) {
      setSubView('my_sets');
    }
  }, [folderJumpSeq, isGuest]);

  const lastFeedbackJumpSeqRef = useRef(feedbackJumpSeq);

  useEffect(() => {
    if (feedbackJumpSeq > 0 && feedbackJumpSeq !== lastFeedbackJumpSeqRef.current) {
      lastFeedbackJumpSeqRef.current = feedbackJumpSeq;
      setSubView('feedback');
    }
  }, [feedbackJumpSeq]);

  useEffect(() => {
    if (trackJumpRequest?.seq > 0 && trackJumpRequest?.trackId) {
      setSubView('catalog');
      setSelectedTrack(trackJumpRequest.trackId);
      setSelectedUnit('all');
      setSelectedIeltsTopic('all');
    }
  }, [trackJumpRequest?.seq, trackJumpRequest?.trackId]);

  // Scroll to top only after the newly selected tab view commits.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, 0);
    }
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
  }, [subView]);

  const switchTab = useCallback((nextTab) => {
    if (isGuest && nextTab === 'my_sets') {
      if (onOpenAuth) onOpenAuth('/home?tab=my-sets');
      return;
    }
    if (nextTab === subView) return;
    setSubView(nextTab);
    if (nextTab === 'catalog' || nextTab === 'my_sets') {
      saveHomeTab(userId, nextTab);
    }
    const tabParam = nextTab === 'my_sets' ? 'my-sets' : nextTab;
    historyAdapter.navigateToLibrary(false, nextTab, { tab: tabParam });
  }, [isGuest, onOpenAuth, userId, subView]);

  // Debounced server search for lemma hits
  useEffect(() => {
    const seq = ++searchSeqRef.current;
    const q = searchQuery.trim();
    if (!q || q.length < 2) {
      setLemmaHits([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const searchPromise =
        selectedTrack === 'advanced_group'
          ? Promise.all([
              searchLibraryApi({ q, track: 'academic_nawl', topic: '', limit: 20, signal: controller.signal }),
              searchLibraryApi({ q, track: 'toeic_core', topic: '', limit: 20, signal: controller.signal }),
            ]).then(([nawlRes, toeicRes]) => {
              const allowedTracks = new Set(['academic_nawl', 'toeic_core']);
              const merged = new Map();
              for (const res of [nawlRes, toeicRes]) {
                const list = Array.isArray(res?.lemmas) ? res.lemmas : [];
                for (const lm of list) {
                  const scopedSets = (Array.isArray(lm?.sets) ? lm.sets : []).filter((s) =>
                    allowedTracks.has(s?.track)
                  );
                  if (scopedSets.length === 0) continue;
                  const existing = merged.get(lm.lemmaId);
                  if (!existing) {
                    merged.set(lm.lemmaId, { ...lm, sets: scopedSets });
                  } else {
                    const seenSetIds = new Set(existing.sets.map((s) => s.id));
                    for (const s of scopedSets) {
                      if (!seenSetIds.has(s.id)) {
                        seenSetIds.add(s.id);
                        existing.sets.push(s);
                      }
                    }
                  }
                }
              }
              return { lemmas: Array.from(merged.values()).slice(0, 20) };
            })
          : searchLibraryApi({
              q,
              track: selectedTrack === 'all' ? '' : selectedTrack,
              topic: selectedTrack === 'ielts_topic' && selectedIeltsTopic !== 'all' ? selectedIeltsTopic : '',
              limit: 20,
              signal: controller.signal,
            });

      searchPromise
        .then((res) => {
          if (seq === searchSeqRef.current && !controller.signal.aborted) {
            setLemmaHits(Array.isArray(res?.lemmas) ? res.lemmas : []);
          }
        })
        .catch(() => {
          if (seq === searchSeqRef.current && !controller.signal.aborted) {
            setLemmaHits([]);
          }
        });
    }, 280);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, selectedTrack, selectedIeltsTopic]);

  const allCatalogSets = useMemo(() => (Array.isArray(manifest?.sets) ? manifest.sets : []), [manifest]);
  const enrolledSets = useMemo(() => allCatalogSets.filter((s) => s.isEnrolled), [allCatalogSets]);

  const filteredSets = useMemo(() => {
    const q = formatCatalogText(searchQuery).trim().toLowerCase();
    return allCatalogSets.filter((s) => {
      if (selectedTrack === 'advanced_group') {
        if (s.track !== 'academic_nawl' && s.track !== 'toeic_core') return false;
      } else if (selectedTrack !== 'all' && s.track !== selectedTrack) {
        return false;
      }
      if (selectedTrack === 'toeic_lesson' && selectedUnit !== 'all' && !String(s.unitGroup || '').toLowerCase().includes(selectedUnit.toLowerCase())) {
        return false;
      }
      if (selectedTrack === 'ielts_topic' && selectedIeltsTopic !== 'all' && s.topicTag !== selectedIeltsTopic) {
        return false;
      }
      if (q) {
        const hay = formatCatalogText(`${s.title} ${s.description} ${s.unitGroup} ${s.topicTag}`).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allCatalogSets, selectedTrack, selectedUnit, selectedIeltsTopic, searchQuery]);

  useEffect(() => {
    setVisibleCount(CATALOG_PAGE_SIZE);
  }, [selectedTrack, selectedUnit, selectedIeltsTopic, searchQuery]);

  const displayedSets = useMemo(() => filteredSets.slice(0, visibleCount), [filteredSets, visibleCount]);
  const remainingSets = Math.max(0, filteredSets.length - displayedSets.length);

  const handleOpenPreview = async (setSummary) => {
    setIsPreviewLoading(true);
    setPreviewDetail(null);
    try {
      const detail = await fetchLibrarySetDetail(setSummary.id, { userId, expectedVersion: setSummary.version });
      setPreviewDetail(detail);
    } catch {
      toast('Không tải được chi tiết bộ từ này.', { type: 'error' });
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleOpenTopicView = async (topic) => {
    setIsPreviewLoading(true);
    setPreviewDetail(null);
    try {
      const detail = await fetchLibraryTopicView('essential_1000', topic.id, { userId });
      setPreviewDetail(detail);
    } catch {
      toast('Không tải được chủ đề này.', { type: 'error' });
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleStartStudy = async (setOrDetail) => {
    const targetId = setOrDetail?.id;
    if (targetId && forkingSetIdsRef.current.has(targetId)) return;
    if (isGuest) {
      if (onOpenAuth) onOpenAuth();
      return;
    }
    try {
      let detail = setOrDetail;
      if (!Array.isArray(detail?.cards)) {
        detail = await fetchLibrarySetDetail(setOrDetail.id, { userId, expectedVersion: setOrDetail.version });
      }
      if (!detail.isTopicView) {
        await enrollLibrarySet(detail.id).catch(() => {});
      }
      const [progressMap, starSet] = await Promise.all([
        getCachedLemmaProgressMap(userId),
        getCachedLemmaStars(userId),
      ]);
      const hydrated = resolveLibrarySetForStudy(detail, progressMap, starSet);
      setPreviewDetail(null);
      if (onStartLibraryStudy) onStartLibraryStudy(hydrated);
      loadManifest(true);
    } catch {
      toast('Không mở được phiên học bộ từ này.', { type: 'error' });
    }
  };

  const handleUnenroll = async (e, setId) => {
    e.stopPropagation();
    try {
      await unenrollLibrarySet(setId);
      toast('Đã gỡ bộ từ khỏi danh sách theo học (tiến độ từ vựng vẫn được giữ).', { type: 'info' });
      loadManifest(true);
    } catch {
      toast('Không thể gỡ bộ từ lúc này.', { type: 'error' });
    }
  };

  const handleFork = async (setId) => {
    if (!setId || forkingSetIdsRef.current.has(setId)) return;
    if (isGuest) {
      if (onOpenAuth) onOpenAuth();
      return;
    }
    let idemKey = forkIdemKeyBySetRef.current.get(setId);
    if (!idemKey) {
      idemKey = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `fork-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      forkIdemKeyBySetRef.current.set(setId, idemKey);
    }
    forkingSetIdsRef.current.add(setId);
    setForkingSetIds(new Set(forkingSetIdsRef.current));
    try {
      const res = await forkLibrarySet(setId, { idempotencyKey: idemKey });
      forkIdemKeyBySetRef.current.delete(setId);
      if (res?.set && onForkLibrarySet) {
        setPreviewDetail(null);
        onForkLibrarySet(res.set);
        toast(`Đã tạo bản sao cá nhân "${res.set.title}"`, { type: 'success' });
      }
    } catch {
      toast('Không tạo được bản sao cá nhân.', { type: 'error' });
    } finally {
      forkingSetIdsRef.current.delete(setId);
      setForkingSetIds(new Set(forkingSetIdsRef.current));
    }
  };

  const tracks = Array.isArray(manifest?.tracks) ? manifest.tracks : [];
  const essentialTopics = Array.isArray(manifest?.essentialTopics) ? manifest.essentialTopics : [];
  const toeicUnits = Array.isArray(manifest?.toeicUnits) ? manifest.toeicUnits : [];
  const ieltsTopics = Array.isArray(manifest?.ieltsTopics) ? manifest.ieltsTopics : [];

  return (
    <div
      className={`catalog-workspace quizlet-dashboard-layout ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}
      data-subview={subView}
    >
      <WorkspaceSidebar
        subView={subView}
        onSwitchTab={switchTab}
        catalogCount={Number(manifest?.totalPublishedSets || 0)}
        mySetsCount={sets.length + enrolledSets.length}
        sets={sets}
        folders={folders}
        activeFolderId={activeFolderId}
        isGuest={isGuest}
        isCollapsed={isSidebarCollapsed}
        onOpenFolder={libraryHomeProps.onOpenFolder}
        onClearFolderFilter={libraryHomeProps.onClearFolderFilter}
        onCreateFolder={libraryHomeProps.onCreateFolder}
        onRenameFolder={libraryHomeProps.onRenameFolder}
        onDeleteFolder={libraryHomeProps.onDeleteFolder}
        onMoveSets={libraryHomeProps.onMoveSets}
        onOpenFeedback={libraryHomeProps.onOpenFeedback}
      />

      <div className="catalog-workspace-main">
        {/* Tablet-only (769–960px) switcher + Catalog quick actions; hidden on Desktop (>960px) for my_sets/dictionary */}
        <nav className="catalog-top-switcher" aria-label="Điều hướng nhanh">
          <div className="catalog-switcher-pills catalog-tablet-only-pills" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'catalog'}
              className={`catalog-tab-btn ${subView === 'catalog' ? 'active' : ''}`}
              onClick={() => switchTab('catalog')}
            >
              <span className="catalog-tab-label-full">Kho từ vựng có sẵn</span>
              <span className="catalog-tab-label-short" aria-hidden="true">Kho từ</span>
              {manifest?.totalPublishedSets > 0 && (
                <span className="catalog-tab-count">{manifest.totalPublishedSets}</span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subView === 'my_sets'}
              className={`catalog-tab-btn ${subView === 'my_sets' ? 'active' : ''}`}
              onClick={() => switchTab('my_sets')}
            >
              <span className="catalog-tab-label-full">Bộ từ của tôi</span>
              <span className="catalog-tab-label-short" aria-hidden="true">Bộ của tôi</span>
              <span className="catalog-tab-count">{sets.length + enrolledSets.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subView === 'dictionary'}
              className={`catalog-tab-btn ${subView === 'dictionary' ? 'active' : ''}`}
              onClick={() => switchTab('dictionary')}
            >
              <span>Từ điển</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subView === 'feedback'}
              className={`catalog-tab-btn catalog-tab-feedback ${subView === 'feedback' ? 'active' : ''}`}
              onClick={() => switchTab('feedback')}
              title="Xem lỗi & góp ý cộng đồng hoặc tạo báo lỗi mới"
            >
              <span>Lỗi &amp; Góp ý</span>
            </button>
          </div>

          {subView !== 'dictionary' && subView !== 'feedback' && (
            <div className="catalog-top-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                if (isGuest) {
                  if (onOpenAuth) onOpenAuth('/home?tab=my-sets');
                  return;
                }
                if (libraryHomeProps.onOpenImport) libraryHomeProps.onOpenImport();
              }}
            >
              Nhập Quizlet / Sheet
            </button>
            {subView !== 'my_sets' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  if (isGuest) {
                    if (onOpenAuth) onOpenAuth('/home?tab=my-sets');
                    return;
                  }
                  if (libraryHomeProps.onCreateSet) libraryHomeProps.onCreateSet();
                }}
              >
                Tạo bộ từ mới
              </button>
            )}
          </div>
        )}
      </nav>

      {subView === 'attribution' ? (
        <Suspense fallback={<WorkspaceFallback label="Đang tải thông tin nguồn..." />}>
          <AttributionPanel onBackToCatalog={() => switchTab('catalog')} />
        </Suspense>
      ) : subView === 'feedback' ? (
        <Suspense fallback={<WorkspaceFallback label="Đang tải trang Lỗi & Góp ý..." />}>
          <FeedbackPage currentUser={currentUser} />
        </Suspense>
      ) : subView === 'dictionary' ? (
        <Suspense fallback={<WorkspaceFallback label="Đang tải từ điển..." />}>
          <DictionaryView
            sets={sets}
            onUpdateSet={libraryHomeProps.onUpdateSet}
            currentUser={currentUser}
            onOpenAuth={onOpenAuth}
            initialTerm={dictionaryJumpRequest?.term || ''}
            jumpSeq={dictionaryJumpRequest?.seq || 0}
          />
        </Suspense>
      ) : subView === 'my_sets' ? (
        <div className="catalog-mysets-wrap">
          <Suspense fallback={<WorkspaceFallback label="Đang tải thư viện của tôi..." />}>
            <LibraryHome
              folders={folders}
              sets={sets}
              activeSetId={activeSetId}
              activeFolderId={activeFolderId}
              currentUser={currentUser}
              enrolledLibrarySets={enrolledSets}
              onOpenLibrarySet={handleStartStudy}
              onUnenrollLibrarySet={handleUnenroll}
              onBrowseCatalog={() => switchTab('catalog')}
              {...libraryHomeProps}
            />
          </Suspense>
        </div>
      ) : (
        <div className="catalog-browse-body qf-catalog-shell">
          {/* Primary Hero & Unified Search */}
          <div className="catalog-hero-bar">
            <div className="catalog-hero-copy">
              <h1 className="catalog-hero-title">Kho từ vựng có sẵn</h1>
              <p className="catalog-hero-sub">
                TOEIC, IELTS và từ thiết yếu · CEFR A1-C1
              </p>
            </div>
            <div className="catalog-search-box">
              <Search size={16} className="catalog-search-icon" />
              <input
                type="text"
                className="catalog-search-input"
                placeholder="Tìm bộ từ, chủ đề hoặc từ vựng..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button type="button" className="btn btn-icon btn-ghost" onClick={() => setSearchQuery('')} aria-label="Xóa tìm kiếm">
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {/* Unified Continue Studying Strip */}
          {enrolledSets.length > 0 && !searchQuery && (
            <section className="catalog-continue-section" aria-label="Học tiếp">
              <div className="catalog-strip-head">
                <h2 className="catalog-section-title">Học tiếp</h2>
                {enrolledSets.length > 4 && (
                  <button type="button" className="btn btn-ghost btn-sm catalog-view-all" onClick={() => switchTab('my_sets')}>
                    Xem tất cả ({enrolledSets.length}) →
                  </button>
                )}
              </div>
              <div className="catalog-continue-row">
                {enrolledSets.slice(0, 4).map((s) => {
                  const pct = s.lemmaCount > 0 ? Math.round((s.learnedCount / s.lemmaCount) * 100) : 0;
                  return (
                    <div key={s.id} className="catalog-continue-card">
                      {s.cefrBand && (
                        <div className="catalog-card-top">
                          <span className={`catalog-cefr-pill cefr-${s.cefrBand.charAt(0).toLowerCase()}`}>{s.cefrBand}</span>
                        </div>
                      )}
                      <div className="catalog-card-title">{formatCatalogText(s.title)}</div>
                      <div className="catalog-progress-bar">
                        <div className="catalog-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="catalog-continue-foot">
                        <span>{s.learnedCount}/{s.lemmaCount} từ</span>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => handleStartStudy(s)}>
                          Tiếp tục
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Streamlined Warm Paper Curated Overview when browsing All without search */}
          {selectedTrack === 'all' && !searchQuery.trim() && (
            <WarmPaperCatalogOverview
              sets={sets}
              allCatalogSets={allCatalogSets}
              essentialTopics={essentialTopics}
              learningProfile={learningProfile}
              onOpenOnboardingGuide={onOpenOnboardingGuide}
              onPreviewSet={handleOpenPreview}
              onCreateSet={() => {
                if (isGuest) {
                  if (onOpenAuth) onOpenAuth('/home?tab=my-sets');
                  return;
                }
                if (libraryHomeProps.onCreateSet) libraryHomeProps.onCreateSet();
              }}
              onOpenMySets={() => switchTab('my_sets')}
              onSelectTrack={(trackId) => {
                setSelectedTrack(trackId);
                setSelectedUnit('all');
                setSelectedIeltsTopic('all');
              }}
              onOpenTopicView={handleOpenTopicView}
            />
          )}

          {/* Track Filter Pills */}
          <div className="catalog-track-pills" role="group" aria-label="Lọc theo lộ trình">
            <button
              type="button"
              className={`catalog-pill ${selectedTrack === 'all' ? 'active' : ''}`}
              onClick={() => { setSelectedTrack('all'); setSelectedUnit('all'); setSelectedIeltsTopic('all'); }}
            >
              Tất cả ({allCatalogSets.length})
            </button>
            {tracks.map((tr) => (
              <button
                key={tr.id}
                type="button"
                className={`catalog-pill ${selectedTrack === tr.id ? 'active' : ''}`}
                onClick={() => { setSelectedTrack(tr.id); setSelectedUnit('all'); setSelectedIeltsTopic('all'); }}
              >
                {tr.shortTitle} ({tr.setCount})
              </button>
            ))}
          </div>

          {/* Track-specific Sub-filters */}
          {selectedTrack === 'essential_1000' && (
            <div className="catalog-subfilter-bar">
              <button
                type="button"
                className={`catalog-sub-pill ${essentialMode === 'sets' ? 'active' : ''}`}
                onClick={() => setEssentialMode('sets')}
              >
                40 bộ theo tần suất (25 từ/bộ)
              </button>
              <button
                type="button"
                className={`catalog-sub-pill ${essentialMode === 'topics' ? 'active' : ''}`}
                onClick={() => setEssentialMode('topics')}
              >
                Lọc theo 16 Chủ đề đời sống
              </button>
            </div>
          )}

          {selectedTrack === 'toeic_lesson' && toeicUnits.length > 0 && (
            <div className="catalog-subfilter-bar">
              <button
                type="button"
                className={`catalog-sub-pill ${selectedUnit === 'all' ? 'active' : ''}`}
                onClick={() => setSelectedUnit('all')}
              >
                Tất cả 10 khối
              </button>
              {toeicUnits.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className={`catalog-sub-pill ${selectedUnit === u.en ? 'active' : ''}`}
                  onClick={() => setSelectedUnit(u.en)}
                >
                  {u.range}: {u.vi}
                </button>
              ))}
            </div>
          )}

          {selectedTrack === 'ielts_topic' && ieltsTopics.length > 0 && (
            <div className="catalog-subfilter-bar">
              <button
                type="button"
                className={`catalog-sub-pill ${selectedIeltsTopic === 'all' ? 'active' : ''}`}
                onClick={() => setSelectedIeltsTopic('all')}
              >
                Tất cả 24 chủ đề
              </button>
              {ieltsTopics.map((tp) => (
                <button
                  key={tp.id}
                  type="button"
                  className={`catalog-sub-pill ${selectedIeltsTopic === tp.id ? 'active' : ''}`}
                  onClick={() => setSelectedIeltsTopic(tp.id)}
                >
                  {tp.vi}
                </button>
              ))}
            </div>
          )}

          {/* Lemma Search Hits: flat rows linking to containing set previews */}
          {lemmaHits.length > 0 && (
            <div className="catalog-lemma-hits">
              <div className="catalog-lemma-hits-label">Từ vựng khớp trong kho ({lemmaHits.length}) · bấm để xem bộ từ chứa từ này:</div>
              <div className="catalog-lemma-chips">
                {lemmaHits.slice(0, 12).map((lm) => {
                  const hitSets = Array.isArray(lm.sets) ? lm.sets : [];
                  const primarySet = hitSets[0] || null;
                  return (
                    <div key={lm.lemmaId} className="catalog-lemma-chip">
                      <button
                        type="button"
                        className="catalog-lemma-chip-btn"
                        disabled={!primarySet}
                        onClick={() => primarySet && handleOpenPreview(primarySet)}
                      >
                        <strong>{lm.word}</strong> ({lm.pos}) · {formatCatalogText(lm.meaningVi)}
                      </button>
                      {hitSets.length > 0 && (
                        <div className="catalog-lemma-set-links">
                          {hitSets.slice(0, 2).map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              className="catalog-lemma-set-tag"
                              onClick={() => handleOpenPreview(s)}
                            >
                              {formatCatalogText(s.title)} →
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="catalog-strip-head">
            <h2 className="catalog-section-title">Danh sách học phần</h2>
            <span className="catalog-count-meta">
              {selectedTrack === 'essential_1000' && essentialMode === 'topics'
                ? `${essentialTopics.length} chủ đề`
                : `${filteredSets.length} học phần`}
            </span>
          </div>

          {/* 1000 Essential Topic Grid View OR Standard Set Cards Grid */}
          {selectedTrack === 'essential_1000' && essentialMode === 'topics' ? (
            <div className="catalog-grid catalog-topic-grid">
              {essentialTopics.map((tp, index) => (
                <article key={tp.id} className="catalog-set-card catalog-topic-card">
                  <div className="catalog-card-top">
                    <span className="catalog-topic-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                    <span className="catalog-count-meta">
                      {tp.lemmaCount > 0 ? `${tp.lemmaCount} từ` : '1000 Thiết yếu'}
                    </span>
                  </div>
                  <h3 className="catalog-card-title">{formatCatalogText(tp.label)}</h3>
                  <p className="catalog-card-desc">{formatCatalogText(tp.en)}</p>
                  <div className="catalog-card-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => handleOpenTopicView(tp)} aria-label={`Xem và học chủ đề ${tp.label}`}>
                      Xem chủ đề
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : isManifestLoading ? (
            <div className="catalog-empty-state">Đang tải kho từ vựng có sẵn...</div>
          ) : filteredSets.length === 0 ? (
            <div className="catalog-empty-state">
              {allCatalogSets.length === 0
                ? 'Kho từ vựng đang được nạp dữ liệu. Bạn vẫn có thể chuyển sang "Bộ từ của tôi" để tạo hoặc nhập từ Quizlet bình thường.'
                : lemmaHits.length > 0
                  ? 'Không có tiêu đề bộ từ trùng khớp trực tiếp: hãy bấm vào từ vựng khớp ở trên để mở xem trước bộ từ tương ứng.'
                  : 'Không tìm thấy bộ từ nào khớp bộ lọc hiện tại.'}
            </div>
          ) : (
            <>
              <div className="catalog-grid">
                {displayedSets.map((s) => {
                  const pct = s.lemmaCount > 0 ? Math.round((s.learnedCount / s.lemmaCount) * 100) : 0;
                  return (
                    <article key={s.id} className={`catalog-set-card ${s.isEnrolled ? 'enrolled' : ''}`}>
                      <div className="catalog-card-top">
                        <span className={s.cefrBand ? `catalog-cefr-pill cefr-${s.cefrBand.charAt(0).toLowerCase()}` : 'catalog-track-badge'}>{s.cefrBand || s.track}</span>
                        <span className="catalog-count-meta">{s.lemmaCount} thẻ</span>
                      </div>
                      <h3 className="catalog-card-title">{formatCatalogText(s.title)}</h3>
                      {s.unitGroup && <div className="catalog-card-unit">{formatCatalogText(s.unitGroup)}</div>}
                      {s.isEnrolled ? (
                        <>
                          <div className="catalog-progress-bar">
                            <div className="catalog-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="catalog-progress-text">
                            Đã học {s.learnedCount}/{s.lemmaCount} từ{s.reviewDueCount > 0 ? ` • ${s.reviewDueCount} cần ôn` : ''}
                          </div>
                        </>
                      ) : (
                        s.description && <p className="catalog-card-desc">{formatCatalogText(s.description)}</p>
                      )}
                      <div className="catalog-card-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleOpenPreview(s)}
                          onTouchStart={(e) => e.stopPropagation()}
                        >
                          {isGuest ? 'Xem thử 5 thẻ' : 'Xem trước'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleStartStudy(s)}
                          onTouchStart={(e) => e.stopPropagation()}
                        >
                          {s.isEnrolled ? 'Học tiếp' : 'Học ngay'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              {remainingSets > 0 && (
                <div className="catalog-load-more-wrap">
                  <button
                    type="button"
                    className="btn btn-secondary catalog-load-more-btn"
                    onClick={() => setVisibleCount((c) => c + CATALOG_PAGE_SIZE)}
                  >
                    Xem thêm học phần ({remainingSets} bộ còn lại)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <footer className="catalog-footer">
        <button
          type="button"
          className="catalog-footer-link"
          aria-current={subView === 'attribution' ? 'page' : undefined}
          onClick={() => switchTab('attribution')}
        >
          Nguồn &amp; Giấy phép
        </button>
      </footer>
      </div>

      {/* Mobile Bottom Tab Bar — Home/Catalog/My Sets/Dictionary only (<=768px, z-index 90 < modals 1200) */}
      <nav className="mobile-bottom-tab-bar" aria-label="Điều hướng nhanh di động">
        <button
          type="button"
          className={`mobile-bottom-tab-item ${subView === 'catalog' ? 'active' : ''}`}
          aria-current={subView === 'catalog' ? 'page' : undefined}
          onClick={() => switchTab('catalog')}
        >
          <Library size={20} aria-hidden="true" />
          <span>Kho từ</span>
        </button>
        <button
          type="button"
          className={`mobile-bottom-tab-item ${subView === 'my_sets' ? 'active' : ''}`}
          aria-current={subView === 'my_sets' ? 'page' : undefined}
          onClick={() => switchTab('my_sets')}
        >
          <BookOpen size={20} aria-hidden="true" />
          <span>Bộ của tôi</span>
        </button>
        <button
          type="button"
          className={`mobile-bottom-tab-item ${subView === 'dictionary' ? 'active' : ''}`}
          aria-current={subView === 'dictionary' ? 'page' : undefined}
          onClick={() => switchTab('dictionary')}
        >
          <BookA size={20} aria-hidden="true" />
          <span>Từ điển</span>
        </button>
        <button
          type="button"
          className="mobile-bottom-tab-item is-create"
          onClick={() => {
            if (isGuest) {
              if (onOpenAuth) onOpenAuth('/home?tab=my-sets');
              return;
            }
            if (libraryHomeProps.onCreateSet) libraryHomeProps.onCreateSet();
          }}
        >
          <PlusCircle size={20} aria-hidden="true" />
          <span>+ Tạo</span>
        </button>
      </nav>

      {(previewDetail || isPreviewLoading) && (
        <Suspense fallback={null}>
          <CatalogPreviewModal
            setDetail={previewDetail}
            isLoading={isPreviewLoading}
            isGuest={isGuest}
            isForking={Boolean(previewDetail?.id && forkingSetIds.has(previewDetail.id))}
            onClose={() => { setPreviewDetail(null); setIsPreviewLoading(false); }}
            onStartStudy={handleStartStudy}
            onForkSet={handleFork}
            onRequireAuth={() => {
              setPreviewDetail(null);
              if (onOpenAuth) onOpenAuth();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
