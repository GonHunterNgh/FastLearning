import { useState, useEffect, useCallback, useRef } from 'react';
import { historyAdapter } from '../navigation/historyAdapter';
import {
  fetchLibraryManifest,
  fetchLibrarySetDetail,
  getCachedLemmaProgressMap,
  getCachedLemmaStars,
  resolveLibrarySetForStudy,
  subscribeLibraryProgress,
  flushLemmaProgressQueue,
} from '../services/libraryStore';

const ACTIVE_LIB_SET_STORAGE_KEY = 'quizfast_active_library_set_id_v1';

export function useLibraryStudyState({ currentUser, showLibrary, setShowLibrary, setActiveMode, setActiveStudyMode }) {
  const userId = String(currentUser?.id ?? 'guest');
  const [activeLibrarySet, setActiveLibrarySet] = useState(null);
  const [enrolledLibrarySets, setEnrolledLibrarySets] = useState([]);
  const enrolledRef = useRef([]);
  const activeLibRef = useRef(null);
  const rawDetailsRef = useRef(new Map());
  const navGenRef = useRef(0);
  const bootRestoreDoneForUserRef = useRef(null);

  const clearActiveLibrarySet = useCallback(() => {
    navGenRef.current += 1;
    try { sessionStorage.removeItem(ACTIVE_LIB_SET_STORAGE_KEY); } catch {}
    activeLibRef.current = null;
    setActiveLibrarySet(null);
  }, []);

  enrolledRef.current = enrolledLibrarySets;
  activeLibRef.current = activeLibrarySet;

  const hydrateAll = useCallback(async (uid) => {
    const [progressMap, starSet] = await Promise.all([
      getCachedLemmaProgressMap(uid),
      getCachedLemmaStars(uid),
    ]);
    const hydratedList = [];
    for (const detail of rawDetailsRef.current.values()) {
      hydratedList.push(resolveLibrarySetForStudy(detail, progressMap, starSet));
    }
    setEnrolledLibrarySets(hydratedList);
    setActiveLibrarySet((prev) => {
      if (!prev) return prev;
      const raw = rawDetailsRef.current.get(prev.id) || prev;
      return resolveLibrarySetForStudy(raw, progressMap, starSet);
    });
  }, []);

  const refreshEnrolledLibrarySets = useCallback(async () => {
    if (!currentUser?.id) {
      rawDetailsRef.current.clear();
      setEnrolledLibrarySets([]);
      return [];
    }
    const uid = String(currentUser.id);
    try {
      const manifest = await fetchLibraryManifest({ userId: uid, forceRefresh: false });
      const enrolledMeta = (Array.isArray(manifest?.sets) ? manifest.sets : []).filter((s) => s.isEnrolled);
      if (enrolledMeta.length === 0) {
        rawDetailsRef.current.clear();
        setEnrolledLibrarySets([]);
        return [];
      }
      const details = await Promise.all(
        enrolledMeta.map((s) =>
          fetchLibrarySetDetail(s.id, { userId: uid, expectedVersion: s.version })
            .then((d) => ({ ...d, enrolledAt: s.enrolledAt || d.enrolledAt || '' }))
            .catch(() => null)
        )
      );
      const nextMap = new Map();
      for (const d of details) {
        if (d && d.id) nextMap.set(d.id, d);
      }
      rawDetailsRef.current = nextMap;
      await hydrateAll(uid);
      return Array.from(nextMap.values());
    } catch {
      return [];
    }
  }, [currentUser?.id, hydrateAll]);

  // Load enrolled sets on login / account switch and subscribe to live SRS / Star / Undo changes
  useEffect(() => {
    refreshEnrolledLibrarySets();
    const unsub = subscribeLibraryProgress((ev) => {
      if (!currentUser?.id) return;
      if (ev?.userId && String(ev.userId) !== String(currentUser.id)) return;
      hydrateAll(String(currentUser.id)).catch(() => {});
    });
    return unsub;
  }, [currentUser?.id, refreshEnrolledLibrarySets, hydrateAll]);

  // Persist active library set ID for F5 reload recovery
  useEffect(() => {
    try {
      if (!showLibrary && activeLibrarySet?.id && !activeLibrarySet.isTopicView) {
        sessionStorage.setItem(ACTIVE_LIB_SET_STORAGE_KEY, activeLibrarySet.id);
      } else if (
        bootRestoreDoneForUserRef.current === (currentUser?.id ? String(currentUser.id) : null)
        && (showLibrary || !activeLibrarySet)
      ) {
        sessionStorage.removeItem(ACTIVE_LIB_SET_STORAGE_KEY);
      }
    } catch {}
  }, [showLibrary, activeLibrarySet?.id, activeLibrarySet?.isTopicView, currentUser?.id]);

  // Clear activeLibrarySet when returning to library view
  useEffect(() => {
    if (showLibrary && activeLibrarySet) {
      setActiveLibrarySet(null);
    }
  }, [showLibrary, activeLibrarySet]);

  const openLibrarySetById = useCallback(async (setId, mode = 'learn') => {
    const myNavGen = ++navGenRef.current;
    if (!setId) return false;
    const uid = String(currentUser?.id ?? 'guest');
    try {
      const cachedRaw = rawDetailsRef.current.get(setId);
      const detail = cachedRaw || await fetchLibrarySetDetail(setId, { userId: uid });
      if (myNavGen !== navGenRef.current) return false;
      if (!detail || !Array.isArray(detail.cards)) return false;
      const [progressMap, starSet] = await Promise.all([
        getCachedLemmaProgressMap(uid),
        getCachedLemmaStars(uid),
      ]);
      if (myNavGen !== navGenRef.current) return false;
      rawDetailsRef.current.set(detail.id, detail);
      const hydrated = resolveLibrarySetForStudy(detail, progressMap, starSet);
      setActiveLibrarySet(hydrated);
      if (mode) {
        setActiveMode(mode);
        if (setActiveStudyMode) setActiveStudyMode(mode);
      }
      setShowLibrary(false);
      return true;
    } catch {
      return false;
    }
  }, [currentUser?.id, setActiveMode, setActiveStudyMode, setShowLibrary]);

  // Restore only when the current history entry confirms a library study session.
  useEffect(() => {
    const uid = currentUser?.id ? String(currentUser.id) : null;
    if (!uid || bootRestoreDoneForUserRef.current === uid) return;
    try {
      const state = historyAdapter.getState();
      const savedLibId = sessionStorage.getItem(ACTIVE_LIB_SET_STORAGE_KEY);
      if (
        savedLibId
        && ((state?.qfView === 'study' && state?.isLibrarySet === true) || (!state && !showLibrary))
      ) {
        const restoreNavGen = navGenRef.current + 1;
        openLibrarySetById(savedLibId, state?.mode || null).then((ok) => {
          if (restoreNavGen !== navGenRef.current) return;
          if (!ok) {
            try { sessionStorage.removeItem(ACTIVE_LIB_SET_STORAGE_KEY); } catch {}
            setShowLibrary(true);
          }
        });
      } else {
        sessionStorage.removeItem(ACTIVE_LIB_SET_STORAGE_KEY);
      }
      bootRestoreDoneForUserRef.current = uid;
    } catch {
      bootRestoreDoneForUserRef.current = uid;
    }
  }, [currentUser?.id]);

  // Online queue flush listener
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid || typeof window === 'undefined') return;
    const onOnline = () => { flushLemmaProgressQueue(String(uid)).catch(() => {}); };
    window.addEventListener('online', onOnline);
    onOnline();
    return () => window.removeEventListener('online', onOnline);
  }, [currentUser?.id]);

  return {
    activeLibrarySet,
    setActiveLibrarySet,
    enrolledLibrarySets,
    enrolledLibrarySetsRef: enrolledRef,
    activeLibrarySetRef: activeLibRef,
    refreshEnrolledLibrarySets,
    openLibrarySetById,
    clearActiveLibrarySet,
    registerActiveLibraryDetail: useCallback((hydratedSet) => {
      navGenRef.current += 1;
      if (hydratedSet?.id && !hydratedSet.isTopicView) {
        rawDetailsRef.current.set(hydratedSet.id, hydratedSet);
      }
      setActiveLibrarySet(hydratedSet);
      refreshEnrolledLibrarySets();
    }, [refreshEnrolledLibrarySets]),
  };
}
