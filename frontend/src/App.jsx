import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import Header from './components/Header';
import CatalogWorkspace from './components/catalog/CatalogWorkspace';
import AppStatusBanners from './components/AppStatusBanners';
import StudyModeStage from './components/StudyModeStage';
import { fetchTodaySchedules } from './services/api';
import {
  getLearningProfile,
  loadStudyPreferences,
  saveLearningProfile,
  shouldShowOnboardingGuide,
  dismissOnboardingForSession,
} from './services/studyPreferences';
import {
  getSets,
  DEFAULT_GUEST_SETS,
  ALL_TEST_SETS,
  getActiveSetId, setActiveSetId,
  getActiveStudyMode, setActiveStudyMode,
  getAppSettings, saveAppSettings,
  getFolders, saveFolders,
  getDeletedFolderIds, addDeletedFolderId, unmarkDeletedFolderId,
  getDeletedSetIds, addDeletedSetId, unmarkDeletedSetId,
  getRecentLearnedCards,
  saveRecentLearnedCards,
  hasSeenHelp,
  markHelpSeen,
  sanitizeSetsData,
} from './services/storage';
import {
  getAuthToken,
  getCurrentUser,
  clearAuthSession,
  logout,
  syncUserData,
  fetchUserData,
  bootstrapLibrary,
  processOfflineSyncQueue,
  fetchAllUsers,
} from './services/auth';
import { detachPushSubscriptionOnLogout } from './services/pushNotification';
import { parseExtensionLaunch } from './services/extensionLaunch';
import { audioPrefetchManager } from './services/audioPrefetchManager';
import * as srsEngine from './services/srsEngine';
import { getSRSStats, isCardDue, getDueCards, getDailyStudyPlan } from './services/srsEngine';
import * as streakService from './services/streakService';
import { getStreakData, hydrateStreakFromServer } from './services/streakService';
import { toggleLemmaStar, clearLibraryUserCache, flushLemmaProgressQueue } from './services/libraryStore';
import { assignSetToFolder, migrateAndEnsureFolders, DEFAULT_FOLDER_ID } from './services/exportFolderEngine';
import { ArrowLeft, Search, Sun, Moon } from 'lucide-react';
import ErrorBoundary, {
  SAFE_MODE_KEY,
  MODE_BREADCRUMB_KEY,
  clearCrashGuard,
} from './components/ErrorBoundary';
import HydrationGate from './components/HydrationGate';
import ToastStack from './components/ToastStack';
import { toast } from './services/toast';
import { BatchFillPill } from './hooks/useBatchFillJob';
import { usePendingApproval } from './hooks/usePendingApproval';
import { useFolderActions } from './hooks/useFolderActions';
import { useDailyQuotaPlan } from './hooks/useDailyQuotaPlan';
import { useLibraryStudyState } from './hooks/useLibraryStudyState';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useCardCrudActions } from './hooks/useCardCrudActions';
import { useBackgroundImportQueue } from './hooks/useBackgroundImportQueue';
import DialogStack from './components/modals/DialogStack';
import { MODAL_IDS } from './components/modals/modalRegistry';
import { useModalStack } from './components/modals/useModal';
import historyAdapter from './navigation/historyAdapter.js';
import { useConfirm } from './components/ConfirmProvider';
import {
  initStorageAdapter,
  getSetsAsync,
  getFoldersAsync,
  getAppSettingsAsync,
  saveSetsAsync,
  scheduleSaveSetsAsync,
  updateCardSRSAsync,
  getActiveStorageSource,
  getPendingSetJournals,
  resolvePendingSetJournalsAsync,
  discardPendingSetJournalsAsync,
} from './services/storageAdapter';
import {
  hasCompletedPushOnboarding,
  markPushOnboardingDone,
  isMobileDevice,
  isRunningAsInstalledApp,
  ensurePushSubscription,
  getNotificationPermissionState,
  isPushNotificationSupported,
} from './services/pushNotification';
import { markAppUsed } from './services/installPrompt';

// Modal Manager: Tất cả modal (gồm ReminderOnboardingModal) được điều phối tập trung qua DialogStack
const AdminWorkspace = React.lazy(() => import('./components/AdminWorkspace'));
const BackgroundImportWidget = React.lazy(() => import('./components/BackgroundImportWidget'));
const InstallAppCard = React.lazy(() => import('./components/InstallAppCard'));

// Greeting dismissal is per account: account B must not inherit A's "đã xem" flag.
const greetingDismissedKey = (userId) => `quizfast_greeting_dismissed__${userId ?? 'guest'}`;

export function resolveInitialShowLibrary({
  isBootingInSafeMode = false,
  hasUser = false,
  pathname = '',
  search = '',
  inStudySession = false,
} = {}) {
  if (isBootingInSafeMode || !hasUser) return true;
  try {
    const cleanPath = String(pathname || '');
    const params = new URLSearchParams(String(search || ''));
    if (params.get('open_set') || params.get('set') || params.get('set_id')) {
      return false;
    }
    // Explicit dictionary/tab deep-links always open CatalogWorkspace even if
    // the same tab previously viewed a Study Set (while plain /home preserves BN2 F5 reload).
    if (
      cleanPath === '/tu-dien' ||
      cleanPath.startsWith('/tu-dien/') ||
      Boolean(params.get('tab'))
    ) {
      return true;
    }
    if (inStudySession) {
      return false;
    }
  } catch {}
  return true;
}

export default function App() {
  const isBootingInSafeMode = useMemo(() => {
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.get('recovery') === '1') return true;
      }
      if (typeof localStorage !== 'undefined' && localStorage.getItem(SAFE_MODE_KEY) === '1') {
        return true;
      }
    } catch {}
    return false;
  }, []);

  const [currentUser, setCurrentUser] = useState(() => getCurrentUser());
  const [bootSnapshot] = useState(() => {
    const initialSets = getSets();
    const loadedFolders = getFolders();
    const migratedFolders = migrateAndEnsureFolders(initialSets, loadedFolders);
    const initialActiveSetId = getActiveSetId(initialSets);
    let initialActiveFolderId = null;
    if (initialActiveSetId) {
      const parentFolder = migratedFolders.find(
        (f) => Array.isArray(f.setIds) && f.setIds.includes(initialActiveSetId)
      );
      if (parentFolder) initialActiveFolderId = parentFolder.id;
    }
    return {
      initialSets,
      migratedFolders,
      initialActiveSetId,
      initialActiveFolderId,
    };
  });
  const [sets, setSets] = useState(bootSnapshot.initialSets);
  const [activeSetId, setActiveId] = useState(bootSnapshot.initialActiveSetId);
  const [activeMode, setActiveMode] = useState(() => (isBootingInSafeMode ? 'learn' : getActiveStudyMode()));
  const [appSettings, setAppSettings] = useState(() => getAppSettings());
  const [folders, setFolders] = useState(bootSnapshot.migratedFolders);
  const [activeFolderId, setActiveFolderId] = useState(bootSnapshot.initialActiveFolderId);
  const [showLibrary, setShowLibrary] = useState(() => {
    let inStudySession = false;
    try {
      inStudySession =
        typeof sessionStorage !== 'undefined' &&
        sessionStorage.getItem('quizfast_in_study_view_v1') === '1';
    } catch {}
    return resolveInitialShowLibrary({
      isBootingInSafeMode,
      hasUser: Boolean(currentUser),
      pathname: typeof window !== 'undefined' ? window.location.pathname : '',
      search: typeof window !== 'undefined' ? window.location.search : '',
      inStudySession,
    });
  });

  useEffect(() => {
    try {
      if (showLibrary) {
        sessionStorage.removeItem('quizfast_in_study_view_v1');
      } else {
        sessionStorage.setItem('quizfast_in_study_view_v1', '1');
      }
    } catch {}
  }, [showLibrary]);
  const [studyBoundaryKey, setStudyBoundaryKey] = useState(0);
  const modeSwitchGenerationRef = useRef(0);
  const [isHydrated, setIsHydrated] = useState(false);
  const [hydratedOwnerId, setHydratedOwnerId] = useState(null);
  // Taskbar/Sidebar mặc định LUÔN MỞ trên Trang chủ Desktop, chỉ đóng khi người dùng chủ động bấm thu gọn
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => !prev);
  }, []);

  // Mark Boot Watchdog as booted once App mounts cleanly, and clear ?recovery=1 URL param if present
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.__QF_BOOTED__ = true;
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.has('recovery')) {
          url.searchParams.delete('recovery');
          historyAdapter.replaceUrl(url.pathname + url.search + url.hash);
        }
      } catch {}
    }
  }, []);

  // Hydration Gate: nạp dữ liệu bất đồng bộ từ Storage Adapter (IndexedDB/LocalStorage)
  useEffect(() => {
    let mounted = true;
    const ownerId = String(currentUser?.id ?? 'guest');
    const ownsHydration = () => mounted && String(getCurrentUser()?.id ?? 'guest') === ownerId;
    setIsHydrated(false);
    setHydratedOwnerId(null);
    initStorageAdapter(ownerId)
      .then(async () => {
        if (!ownsHydration()) return;
        try {
          const [loadedSets, loadedFolders, loadedSettings] = await Promise.all([
            getSetsAsync(ownerId),
            getFoldersAsync(ownerId),
            getAppSettingsAsync(),
          ]);
          if (ownsHydration()) {
            const hasUser = ownerId !== 'guest';
            if (Array.isArray(loadedSets) && (loadedSets.length > 0 || hasUser)) {
              setSets(loadedSets);
            }
            if (Array.isArray(loadedFolders) && (loadedFolders.length > 0 || hasUser)) {
              setFolders(migrateAndEnsureFolders(loadedSets || sets, loadedFolders));
            }
            if (loadedSettings) {
              setAppSettings(loadedSettings);
            }
            setHydratedOwnerId(ownerId);
          }
        } catch (err) {
          console.warn('Hydration load warning:', err);
        } finally {
          if (ownsHydration()) {
            setIsHydrated(true);
          }
        }
      })
      .catch(() => {
        if (ownsHydration()) {
          setIsHydrated(true);
        }
      });

    return () => {
      mounted = false;
    };
  }, [currentUser?.id]);

  const setsRef = useRef(sets);
  useEffect(() => {
    setsRef.current = sets;
  }, [sets]);

  const foldersRef = useRef(folders);
  useEffect(() => {
    foldersRef.current = folders;
  }, [folders]);

  // Giu activeFolderId hop le: null la trang thai hop le (view "Tat ca hoc phan")
  // nen KHONG duoc ep ve folder dau. Chi khi activeFolderId la mot id khong con
  // ton tai (thu muc da bi xoa / dong bo mat) moi roi ve folders[0].id.
  useEffect(() => {
    if (!folders || folders.length === 0) return;
    if (activeFolderId && !folders.some((f) => f.id === activeFolderId)) {
      setActiveFolderId(folders[0].id);
    }
  }, [folders, activeFolderId]);
  const {
    activeModals,
    openModal,
    closeModal,
    closeTopModal,
    hasOpenModal,
    canConsumeBack,
    isModalOpen,
  } = useModalStack();

  const isCreateSetOpen = isModalOpen(MODAL_IDS.CREATE_SET);
  const setIsCreateSetOpen = useCallback((open) => (open ? openModal(MODAL_IDS.CREATE_SET) : closeModal(MODAL_IDS.CREATE_SET)), [openModal, closeModal]);
  const isCreateVocabOpen = isModalOpen(MODAL_IDS.CREATE_VOCAB);
  const setIsCreateVocabOpen = useCallback((open) => (open ? openModal(MODAL_IDS.CREATE_VOCAB) : closeModal(MODAL_IDS.CREATE_VOCAB)), [openModal, closeModal]);
  const isImportOpen = isModalOpen(MODAL_IDS.IMPORT);
  const setIsImportOpen = useCallback((open) => (open ? openModal(MODAL_IDS.IMPORT) : closeModal(MODAL_IDS.IMPORT)), [openModal, closeModal]);
  const isSettingsOpen = isModalOpen(MODAL_IDS.SETTINGS);
  const setIsSettingsOpen = useCallback((open) => (open ? openModal(MODAL_IDS.SETTINGS) : closeModal(MODAL_IDS.SETTINGS)), [openModal, closeModal]);
  const isHandsFreeOpen = isModalOpen(MODAL_IDS.HANDS_FREE);
  const setIsHandsFreeOpen = useCallback((open) => (open ? openModal(MODAL_IDS.HANDS_FREE) : closeModal(MODAL_IDS.HANDS_FREE)), [openModal, closeModal]);
  const isAnalyticsOpen = isModalOpen(MODAL_IDS.ANALYTICS);
  const setIsAnalyticsOpen = useCallback((open) => (open ? openModal(MODAL_IDS.ANALYTICS) : closeModal(MODAL_IDS.ANALYTICS)), [openModal, closeModal]);
  const isAdminOpen = isModalOpen(MODAL_IDS.ADMIN);
  const setIsAdminOpen = useCallback((open) => (open ? openModal(MODAL_IDS.ADMIN) : closeModal(MODAL_IDS.ADMIN)), [openModal, closeModal]);
  const isPushOnboardOpen = isModalOpen(MODAL_IDS.REMINDER_ONBOARDING);
  const setIsPushOnboardOpen = useCallback((open) => (open ? openModal(MODAL_IDS.REMINDER_ONBOARDING) : closeModal(MODAL_IDS.REMINDER_ONBOARDING)), [openModal, closeModal]);
  const isVoiceOnboardOpen = isModalOpen(MODAL_IDS.VOICE_ONBOARDING);
  const setIsVoiceOnboardOpen = useCallback((open) => (open ? openModal(MODAL_IDS.VOICE_ONBOARDING) : closeModal(MODAL_IDS.VOICE_ONBOARDING)), [openModal, closeModal]);
  const isOnboardingGuideOpen = isModalOpen(MODAL_IDS.ONBOARDING_GUIDE);
  const learningOwner = String(currentUser?.id ?? 'guest');
  const [learningProfile, setLearningProfile] = useState(() => getLearningProfile(learningOwner));
  const [trackJumpRequest, setTrackJumpRequest] = useState({ seq: 0, trackId: '' });

  useEffect(() => {
    setLearningProfile(getLearningProfile(learningOwner));
  }, [learningOwner]);

  useEffect(() => {
    const onPrefs = (e) => {
      if (String(e?.detail?.userId ?? '') !== learningOwner) return;
      setLearningProfile(getLearningProfile(learningOwner));
    };
    window.addEventListener('study:learning-profile', onPrefs);
    return () => window.removeEventListener('study:learning-profile', onPrefs);
  }, [learningOwner]);

  const handleSaveLearningProfile = useCallback(async (partial) => {
    const updated = await saveLearningProfile(partial, learningOwner);
    setLearningProfile(updated);
    return updated;
  }, [learningOwner]);

  const handleOpenOnboardingGuide = useCallback((initialPhase = 'goal') => {
    if (!showLibrary) {
      setShowLibrary(true);
    }
    openModal(MODAL_IDS.ONBOARDING_GUIDE, { initialPhase });
  }, [showLibrary, openModal]);

  const [onboardingCheckedOwner, setOnboardingCheckedOwner] = useState(null);

  const handleDismissOnboardingGuide = useCallback(() => {
    startupGreetingEvaluatedRef.current = true;
    dismissOnboardingForSession(learningOwner);
    closeModal(MODAL_IDS.ONBOARDING_GUIDE);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function' && window.scrollY > 120) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [learningOwner, closeModal]);

  const handleJumpRecommendedTrack = useCallback((trackId) => {
    if (!trackId) return;
    setShowLibrary(true);
    setTrackJumpRequest((prev) => ({ seq: prev.seq + 1, trackId }));
  }, []);
  const currentUserRef = useRef(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Tự động đảm bảo thiết bị đã cấp quyền thông báo được đồng bộ subscription với backend (không cần phải vào Settings ấn lưu)
  useEffect(() => {
    if (currentUser?.id && isPushNotificationSupported() && getNotificationPermissionState() === 'granted') {
      ensurePushSubscription(currentUser.id).catch((err) => console.warn(err));
    }
  }, [currentUser?.id]);

  const {
    pendingUser,
    setPendingUser,
    isPendingBannerDismissed,
    isGuestBannerDismissed,
    isCheckingApproval,
    handleCheckPendingApproval,
    handleDismissPendingBanner,
    handleDismissGuestBanner,
  } = usePendingApproval({ currentUser, currentUserRef });
  const [pendingUsersCount, setPendingUsersCount] = useState(0);
  const [recentLearnedCards, setRecentLearnedCards] = useState(() => getRecentLearnedCards());
  const [theme, setTheme] = useState(() => {
    try {
      const stored = localStorage.getItem('fastlearning_theme');
      if (stored === 'dark' || stored === 'light') return stored;
    } catch {}
    return 'light';
  });
  const isHelpOpen = isModalOpen(MODAL_IDS.HELP);
  const setIsHelpOpen = useCallback((open) => (open ? openModal(MODAL_IDS.HELP) : closeModal(MODAL_IDS.HELP)), [openModal, closeModal]);
  const [isDailyGreetingOpen, setIsDailyGreetingOpen] = useState(() => {
    try {
      return !sessionStorage.getItem(greetingDismissedKey(currentUser?.id));
    } catch {
      return true;
    }
  });
  // Admin View Mode: 'dashboard' (full workspace) vs 'student' (pure learner view)
  // Đã đăng nhập → mặc định vào trang học, không rớt về dashboard (ponytail: check localStorage, không verify token; guard thật nằm ở API)
  const [adminViewMode, setAdminViewMode] = useState(() => {
    try {
      if (localStorage.getItem('quizfast_user_v1')) return 'student';
      return localStorage.getItem('quizfast_admin_view_mode') || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });

  const handleToggleAdminViewMode = (mode) => {
    const next = mode || (adminViewMode === 'dashboard' ? 'student' : 'dashboard');
    setAdminViewMode(next);
    try {
      localStorage.setItem('quizfast_admin_view_mode', next);
    } catch (e) {
      console.warn('localStorage error:', e);
    }
  };
  const [streakData, setStreakData] = useState(() => getStreakData());
  const [activeImportJob, setActiveImportJob] = useState(null);
  const [activeBatchJob, setActiveBatchJob] = useState(null);
  const batchAbortControllerRef = useRef(null);
  const isFeedbackOpen = isModalOpen(MODAL_IDS.FEEDBACK);
  const setIsFeedbackOpen = useCallback((open) => (open ? openModal(MODAL_IDS.FEEDBACK) : closeModal(MODAL_IDS.FEEDBACK)), [openModal, closeModal]);
  const [feedbackContext, setFeedbackContext] = useState(null);

  const handleOpenFeedback = useCallback((ctx = null) => {
    setFeedbackContext(ctx);
    openModal(MODAL_IDS.FEEDBACK, { initialContext: ctx });
  }, [openModal]);

  const { confirmDialog } = useConfirm();
  const handledOpenSetParamRef = useRef(false);
  const [extensionLaunch] = useState(() => parseExtensionLaunch(window.location.search));
  const [libraryReadyUserId, setLibraryReadyUserId] = useState(null);
  const extensionLaunchHandled = useRef(false);

  // Open only sets in the hydrated account library (notification/legacy links).
  useEffect(() => {
    if (!isHydrated || !currentUser?.id || libraryReadyUserId !== currentUser.id) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const setId = params.get('open_set') || params.get('set') || params.get('set_id');
      if (!setId || handledOpenSetParamRef.current || extensionLaunch) return;

      const clearOpenSetParam = () => {
        handledOpenSetParamRef.current = true;
        try {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.delete('open_set');
          nextUrl.searchParams.delete('set');
          nextUrl.searchParams.delete('set_id');
          const cleanPath = nextUrl.pathname + (nextUrl.search ? nextUrl.search : '') + nextUrl.hash;
          historyAdapter.replaceUrl(cleanPath);
        } catch {
          historyAdapter.replaceUrl(window.location.pathname);
        }
      };

      const existing = sets.find((s) => s.id === setId);
      clearOpenSetParam();
      if (existing) {
        setActiveId(setId);
        setActiveSetId(setId);
        setShowLibrary(false);
      } else {
        setShowLibrary(true);
      }
    } catch (e) {
      console.warn('Open set link detection error:', e);
    }
  }, [sets, isHydrated, currentUser?.id, libraryReadyUserId, extensionLaunch]);

  // Invite code URL parameter detection
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const inviteParam = params.get('invite');
      if (!inviteParam) return;

      sessionStorage.setItem('quizfast_invite_code', inviteParam);

      if (!currentUserRef.current) {
        window.location.replace(`/?auth=register&invite=${encodeURIComponent(inviteParam)}`);
      }
    } catch (e) {
      console.warn('Invite code detection error:', e);
    }
  }, []);

  // Time-Travel Simulated Date state & Today's Schedules
  const [simulatedDate, setSimulatedDate] = useState(() => {
    try {
      return sessionStorage.getItem('quizfast_simulated_date') || '';
    } catch {
      return '';
    }
  });
  const [todaySchedules, setTodaySchedules] = useState([]);

  const handleSetSimulatedDate = (date) => {
    setSimulatedDate(date);
    try {
      if (date) {
        sessionStorage.setItem('quizfast_simulated_date', date);
      } else {
        sessionStorage.removeItem('quizfast_simulated_date');
      }
    } catch (e) {
      console.warn('sessionStorage error:', e);
    }
  };

  const loadTodaySchedules = useCallback(async () => {
    if (!currentUser) {
      setTodaySchedules([]);
      return;
    }
    try {
      const data = await fetchTodaySchedules(simulatedDate || null);
      setTodaySchedules(data || []);
    } catch (err) {
      console.error('Fetch today schedules error:', err);
    }
  }, [currentUser, simulatedDate]);

  useEffect(() => {
    loadTodaySchedules();
  }, [loadTodaySchedules]);


  // Sync theme to document element and mobile status bar
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.setProperty('color-scheme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0f172a' : '#ffffff');
    }
    try {
      localStorage.setItem('fastlearning_theme', theme);
    } catch (_) {}
  }, [theme]);

  // Listen for theme changes across browser tabs
  useEffect(() => {
    const handleStorageChange = (e) => {
      if (e.key === 'fastlearning_theme' && (e.newValue === 'dark' || e.newValue === 'light')) {
        setTheme(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const handleLogout = useCallback(async (options = { redirect: true }) => {
    // Ticket 04: Chụp token & owner trước khi xóa phiên để gỡ push subscription của thiết bị hiện tại (tránh vòng import auth↔push)
    const capturedToken = getAuthToken();
    const capturedUserId = getCurrentUser()?.id ?? null;
    detachPushSubscriptionOnLogout({
      token: capturedToken,
      userId: capturedUserId,
      timeoutMs: 1500,
    }).catch(() => {});

    // Flush pending library reviews while auth token is still valid (skip on 401 redirect:false)
    if (options?.redirect !== false && capturedUserId != null && capturedToken) {
      await Promise.race([
        flushLemmaProgressQueue(String(capturedUserId)).catch((err) => {
          console.warn('[App] Pre-logout library queue flush warning:', err);
        }),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }

    // C2: Gọi backend logout để thu hồi token trước khi xóa localStorage
    if (options?.redirect !== false) {
      logout().catch((e) => console.error('Logout failed:', e));
    }
    try {
      sessionStorage.setItem('explicit_logged_out', 'true');
      sessionStorage.removeItem('quizfast_in_study_view_v1');
      sessionStorage.removeItem('quizfast_active_library_set_id_v1');
    } catch {}
    if (capturedUserId != null) {
      await clearLibraryUserCache(String(capturedUserId)).catch(() => {});
    }
    setActiveLibrarySet(null);
    clearAuthSession();
    setCurrentUser(null);
    setPendingUsersCount(0);
    // Reset guest view to 6 trial demo words
    const guestFolders = [{
      id: 'folder-demo',
      name: 'Thư mục Mẫu',
      color: '#7282ff',
      setIds: DEFAULT_GUEST_SETS.map((s) => s.id),
      createdAt: new Date().toISOString(),
    }];
    setSets(DEFAULT_GUEST_SETS);
    setActiveId(DEFAULT_GUEST_SETS[0].id);
    setActiveSetId(DEFAULT_GUEST_SETS[0].id, 'guest');
    saveSetsAsync(DEFAULT_GUEST_SETS, 'guest', getSets('guest')).catch(() => {});
    setFolders(guestFolders);
    saveFolders(guestFolders, 'guest');
    setActiveFolderId('folder-demo');
    if (options?.redirect !== false) {
      window.location.href = '/';
    }
  }, []);

  // Cho phép khách duyệt /home Catalog & preview 5 thẻ; chỉ bắt buộc đăng nhập cho route cần tài khoản
  useEffect(() => {
    try {
      const token = localStorage.getItem('quizfast_token_v1');
      const user = localStorage.getItem('quizfast_user_v1');
      if (!token || !user) {
        const params = new URLSearchParams(window.location.search || '');
        const tab = params.get('tab') || '';
        const needsAuth = Boolean(
          extensionLaunch ||
          params.get('invite') ||
          tab === 'my-sets' ||
          tab === 'my_sets' ||
          params.get('open_set') ||
          params.get('set') ||
          params.get('set_id')
        );
        if (needsAuth) {
          const returnUrl = `&returnUrl=${encodeURIComponent(window.location.pathname + window.location.search)}`;
          window.location.replace('/?auth=login' + returnUrl);
          return;
        }
        setShowLibrary(true);
      }
    } catch {
      window.location.replace('/?auth=login');
    }
  }, [extensionLaunch]);

  // Lắng nghe sự kiện phiên hết hạn từ các API request ngầm (401)
  useEffect(() => {
    const onAuthExpired = async () => {
      await handleLogout({ redirect: false });
      const currentPath = typeof window !== 'undefined' ? (window.location.pathname + window.location.search) : '';
      const returnUrlQuery = currentPath && currentPath !== '/' ? `&returnUrl=${encodeURIComponent(currentPath)}` : '';
      window.location.replace(`/?auth=login&expired=1${returnUrlQuery}`);
    };
    if (typeof window !== 'undefined') {
      window.__qfHasAuthExpiredHandler = true;
    }
    window.addEventListener('auth:expired', onAuthExpired);
    return () => {
      if (typeof window !== 'undefined') {
        window.__qfHasAuthExpiredHandler = false;
      }
      window.removeEventListener('auth:expired', onAuthExpired);
    };
  }, [handleLogout]);

  // Load user data and pending users count on mount or when user changes
  useEffect(() => {
    if (!currentUser || !isHydrated || hydratedOwnerId !== String(currentUser.id)) return;

    setLibraryReadyUserId(null);
    let disposed = false;
    // Demo bootstrap is best-effort. A failed seed request must not prevent the
    // authoritative cloud snapshot from loading for an already authenticated user.
    bootstrapLibrary({sets:getSets(currentUser.id),deletedSetIds:getDeletedSetIds(currentUser.id),deletedFolderIds:getDeletedFolderIds(currentUser.id)})
      .catch((bootstrapError) => {
        if (bootstrapError?.status === 401) throw bootstrapError;
        // Âm thầm bỏ qua lỗi đồng bộ bộ từ mẫu — không làm phiền user bằng toast kỹ thuật
        console.warn('Library bootstrap warning (silent):', bootstrapError);
      })
      .then(() => fetchUserData())
      .then(async (cloudData) => {
        if (disposed) return;
        // Dọn hàng đợi offline còn tồn từ phiên trước (sync fail rồi đóng tab):
        // đặt sau khi fetchUserData resolve để snapshot đã nạp ở nhánh 200,
        // delta của lần đẩy queue tính đúng cả phần đã xóa. Hàng đợi rỗng thì
        // hàm tự return ngay, không tốn request.
        const recovered = await processOfflineSyncQueue();
        if (disposed) return;
        if (recovered?.conflict) return;
        if (recovered?.success && recovered.payload) {
          cloudData = {...cloudData,...recovered.payload,unchanged:false};
        }
        const currentLocalSets = await getSetsAsync(currentUser.id);
        if (disposed) return;
        const localDeletedFolderIds = new Set(getDeletedFolderIds(currentUser.id));
        const currentLocalFolders = getFolders(currentUser.id).filter((f) => f && f.id && !localDeletedFolderIds.has(f.id));

        // Server báo dữ liệu chưa đổi (ETag 304): snapshot local đã khớp cloud —
        // nhưng vẫn kiểm tra phòng hờ nếu máy có bộ từ local chưa kịp sync
        if (cloudData?.unchanged) {
          const guestSetIds = new Set(DEFAULT_GUEST_SETS.map((s) => s.id));
          const cachedSetIds = new Set(Array.isArray(cloudData.cachedSetIds) ? cloudData.cachedSetIds : []);
          const localOnlySets = currentLocalSets.filter((s) => s && s.id && !cachedSetIds.has(s.id) && !guestSetIds.has(s.id));
          if (localOnlySets.length > 0) {
            syncUserData(currentLocalSets, currentLocalFolders);
          }
          setLibraryReadyUserId(currentUser.id);
          return;
        }
        const cloudSets = cloudData && Array.isArray(cloudData.sets) ? cloudData.sets : null;
        const rawCloudFolders = cloudData && Array.isArray(cloudData.folders) ? cloudData.folders : [];
        const cloudDeletedFolderIds = cloudData && Array.isArray(cloudData.deleted_folder_ids) ? cloudData.deleted_folder_ids : [];

        // Lưu vết các thư mục đã xóa trên cloud vào local storage để không bao giờ bị hồi sinh
        for (const dfId of cloudDeletedFolderIds) {
          addDeletedFolderId(dfId, currentUser.id);
        }

        const cloudFolders = rawCloudFolders.filter((f) => f && f.id && !localDeletedFolderIds.has(f.id));

        if (cloudSets !== null) {
          // BẢO VỆ DỮ LIỆU TÀI KHOẢN VÀ CHỐNG RÒ RỈ:
          // Đối với tài khoản đã đăng nhập, dữ liệu đám mây (cloudSets) là nguồn sự thật.
          // Tuyệt đối không tự động đắp bộ từ mẫu (Guest Demo) hoặc bộ từ của tài khoản khác vào nick mới!
          const systemDemoSetIds = new Set([
            ...DEFAULT_GUEST_SETS.map((s) => s.id),
            ...ALL_TEST_SETS.map((s) => s.id),
            'set-guest-trial',
            'set-guest-fun-daily',
            'set-demo',
          ]);

          const cloudSetIds = new Set(cloudSets.map((s) => s.id));
          // Chỉ giữ lại những bộ từ THỰC SỰ do người dùng tự tạo khi chưa kịp sync (không thuộc demo/test)
          const localOnlySets = currentLocalSets.filter(
            (s) => s && s.id && !cloudSetIds.has(s.id) && !systemDemoSetIds.has(s.id)
          );

          // Cung cấp các bộ từ mẫu (DEFAULT_GUEST_SETS) để người dùng luôn có sẵn 2-3 bộ từ demo luyện tập (trừ khi đã bấm xóa)
          const userDeletedSetIds = new Set(getDeletedSetIds(currentUser?.id));
          const rawMergedSets = [...cloudSets.filter(s => !userDeletedSetIds.has(s.id)), ...localOnlySets];
          const { sanitized: mergedSets, hasModifications: hasCleanMods } = sanitizeSetsData(rawMergedSets);

          // Giữ lại thư mục local do người dùng tự tạo (loại trừ thư mục mẫu 'folder-demo')
          const cloudFolderIds = new Set(cloudFolders.map((f) => f.id));
          const localOnlyFolders = currentLocalFolders.filter(
            (f) => f && f.id && !cloudFolderIds.has(f.id) && !localDeletedFolderIds.has(f.id) && f.id !== 'folder-demo'
          );

          let rawMergedFolders = cloudFolders.map((cf) => {
            const matchingLocal = currentLocalFolders.find((lf) => lf.id === cf.id);
            if (!matchingLocal || !Array.isArray(matchingLocal.setIds)) return cf;
            const combinedSetIds = Array.from(new Set([...(cf.setIds || []), ...matchingLocal.setIds]));
            return { ...cf, setIds: combinedSetIds };
          }).concat(localOnlyFolders);

          const mergedFolders = migrateAndEnsureFolders(mergedSets, rawMergedFolders);

          const previousSets = setsRef.current;
          await saveSetsAsync(mergedSets, currentUser.id, currentLocalSets);
          if (disposed || setsRef.current !== previousSets) return;
          setsRef.current = mergedSets;
          setSets(mergedSets);

          foldersRef.current = mergedFolders;
          setFolders(mergedFolders);
          saveFolders(mergedFolders, currentUser.id);
          setLibraryReadyUserId(currentUser.id);

          // Chỉ kích hoạt đồng bộ lên cloud nếu CÓ HỌC PHẦN TỰ TẠO THẬT SỰ
          if (localOnlySets.length > 0 || localOnlyFolders.length > 0 || hasCleanMods) {
            syncUserData(mergedSets, mergedFolders);
          }
        }
      })
      .catch(async (err) => {
        if (err?.status === 401) {
          // TH1: Phiên đăng nhập hết hạn -> Đăng xuất và tự động chuyển về trang đăng nhập
          await handleLogout({ redirect: false });
          const currentPath = typeof window !== 'undefined' ? (window.location.pathname + window.location.search) : '';
          const returnUrlQuery = currentPath && currentPath !== '/' ? `&returnUrl=${encodeURIComponent(currentPath)}` : '';
          window.location.replace(`/?auth=login&expired=1${returnUrlQuery}`);
        } else if (err?.isNetworkError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          // TH4: Ngoại tuyến / Mất kết nối mạng
          toast('Bạn đang ngoại tuyến hoặc kết nối mạng không ổn định. Dữ liệu trên máy vẫn an toàn.', {
            type: 'warning',
            key: 'network-offline',
          });
        } else if (err?.status === 403) {
          // TH2: Tài khoản chờ duyệt
          toast('Tài khoản của bạn đang chờ Quản trị viên duyệt. Dữ liệu trên máy vẫn an toàn.', {
            type: 'info',
            key: 'pending-approval',
          });
        } else if (err?.status >= 500 || !err?.status) {
          // Lỗi mạng tạm thời / cold start: giữ dữ liệu local mượt mà & âm thầm retry nền sau 6s
          console.warn('Cloud sync transient error (silent retry scheduled):', err?.status || err?.message);
        } else {
          console.warn('Cloud sync warning (silent):', err?.status || err?.message);
        }
      });

    // 2. If Admin, check pending users count (bỏ qua tài khoản cũ đã chuyển sang Google _migrated_)
    if (currentUser.role === 'admin') {
      fetchAllUsers()
        .then((users) => {
          const pending = users.filter((u) => !u.is_approved && !u.username?.includes('_migrated_')).length;
          setPendingUsersCount(pending);
        })
        .catch(() => {});
    }
    return () => { disposed = true; };
  }, [currentUser?.id, isHydrated, hydratedOwnerId]);

  // Đổi account (login/logout/register) → nạp lại streak của đúng account,
  // đồng thời best-effort đồng bộ streak & freezes từ server overview (non-blocking, silent fail khi offline/chưa đăng nhập).
  useEffect(() => {
    setStreakData(getStreakData(currentUser?.id));
    if (!currentUser?.id) return;
    const token = getAuthToken();
    if (!token) return;
    if (typeof fetch !== 'function') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    let disposed = false;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    fetch('/api/sync/stats/overview?days=90', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      ...(controller ? { signal: controller.signal } : {}),
    })
      .then((res) => (res && res.ok ? res.json() : null))
      .then((overview) => {
        if (disposed || !overview || typeof overview !== 'object') return;
        hydrateStreakFromServer(overview, currentUser.id);
        setStreakData(getStreakData(currentUser.id));
      })
      .catch(() => {});

    return () => {
      disposed = true;
      controller?.abort?.();
    };
  }, [currentUser?.id]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Save folders when changed & sync to server
  const updateFolders = useCallback((newFolders, options = {}) => {
    foldersRef.current = newFolders;
    setFolders(newFolders);
    saveFolders(newFolders);
    if (currentUserRef.current) {
      syncUserData(setsRef.current, newFolders, options);
    }
  }, []);

  // Tự chữa liên kết gãy: folder.setIds trỏ tới bộ từ không còn tồn tại (di chứng
  // vụ wipe cũ) thì lặng lẽ lọc bỏ + đồng bộ bản sạch lên server — user không bao giờ
  // thấy banner. Chỉ ghi khi thực sự thay đổi nên không gây loop render.
  useEffect(() => {
    if (!Array.isArray(folders) || folders.length === 0 || !Array.isArray(sets)) return;
    const liveIds = new Set(sets.map((s) => s.id));
    let changed = false;
    const cleaned = folders.map((f) => {
      if (!Array.isArray(f.setIds)) return f;
      const valid = f.setIds.filter((id) => liveIds.has(id));
      if (valid.length !== f.setIds.length) {
        changed = true;
        return { ...f, setIds: valid };
      }
      return f;
    });
    if (changed) updateFolders(cleaned);
  }, [sets, folders, updateFolders]);

  const pendingStudyWritesRef = useRef(new Set());
  const failedStudyWritesRef = useRef(new Map());
  const [studyWriteConflict, setStudyWriteConflict] = useState(null);
  const [studyWriteResolving, setStudyWriteResolving] = useState(false);
  // Recover journals poisoned by a failed CAS before the previous page closed.
  useEffect(() => {
    const ownerId = String(currentUser?.id ?? 'guest');
    if (!isHydrated) return;
    const unresolved = getPendingSetJournals(ownerId).filter(({ operation }) =>
      operation.conflict === true || (operation.fallback !== true && getActiveStorageSource() === 'indexedDB'));
    if (unresolved.length) {
      if (!failedStudyWritesRef.current.has(ownerId)) failedStudyWritesRef.current.set(ownerId, []);
      setStudyWriteConflict({ ownerId, code: 'STORAGE_CONFLICT', recoveredCount: unresolved.length });
    } else if (studyWriteConflict?.ownerId === ownerId && !failedStudyWritesRef.current.has(ownerId)) {
      setStudyWriteConflict(null);
    }
  }, [currentUser?.id, isHydrated, hydratedOwnerId]);
  const syncPersistedSets = useCallback(async (owner) => {
    const ownerId = String(owner?.id ?? 'guest');
    const snapshot = setsRef.current;
    try {
      for (const retry of failedStudyWritesRef.current.get(ownerId) || []) await retry();
      const committedSets = await getSetsAsync(ownerId);
      const retainedConflicts = getPendingSetJournals(ownerId).filter(({ operation }) => operation.conflict === true);
      if (retainedConflicts.length) {
        throw Object.assign(new Error('Storage content conflict; pending operation retained'), { code: 'STORAGE_CONFLICT' });
      }
      if (currentUserRef.current !== owner || setsRef.current !== snapshot || pendingStudyWritesRef.current.size) return true;
      failedStudyWritesRef.current.delete(ownerId);
      setStudyWriteConflict(null);
      if (owner) {
        const restoreOpts = syncUserData.peekRestoreIntent?.(ownerId);
        syncUserData(committedSets, foldersRef.current, ...(restoreOpts ? [restoreOpts] : []));
      }
      return true;
    } catch (error) {
      if (!failedStudyWritesRef.current.has(ownerId)) failedStudyWritesRef.current.set(ownerId, []);
      setStudyWriteConflict({ ownerId, code: error?.code || 'STORAGE_WRITE_FAILED' });
      toast('Có xung đột dữ liệu chưa được giải quyết. Chọn Giữ local hoặc Bỏ bản local trước khi rời phiên.', {
        type: 'error',
        key: 'study-write-conflict',
        duration: 12000,
      });
      return false;
    }
  }, []);
  const waitForStudyWrites = useCallback(async () => {
    const owner = currentUserRef.current;
    while (pendingStudyWritesRef.current.size) {
      const results = await Promise.all([...pendingStudyWritesRef.current]);
      if (results.includes(false)) return false;
    }
    if (failedStudyWritesRef.current.has(String(owner?.id ?? 'guest'))) {
      // Conflict resolution is explicit. Navigation must not retry or discard
      // a retained journal behind the user's back.
      setStudyWriteConflict((current) => current || {
        ownerId: String(owner?.id ?? 'guest'),
        code: 'STORAGE_CONFLICT',
      });
      return false;
    }
    return currentUserRef.current === owner;
  }, [syncPersistedSets]);

  const resolveStudyWriteConflict = useCallback(async (action) => {
    const owner = currentUserRef.current;
    const ownerId = String(owner?.id ?? 'guest');
    if (!studyWriteConflict || studyWriteConflict.ownerId !== ownerId || studyWriteResolving) return;
    if (pendingStudyWritesRef.current.size) {
      toast('Đang chờ các lần ghi khác hoàn tất. Hãy thử xử lý lại sau ít phút.', {
        type: 'warning', key: 'study-write-resolution-pending',
      });
      return;
    }
    const snapshot = setsRef.current;
    setStudyWriteResolving(true);
    if (action === 'retry-local') {
      try {
        const pendingJournals = getPendingSetJournals(ownerId);
        if (pendingJournals.length) {
          const committedSets = await resolvePendingSetJournalsAsync(ownerId);
          if (currentUserRef.current !== owner || setsRef.current !== snapshot) return;
          failedStudyWritesRef.current.delete(ownerId);
          if (currentUserRef.current === owner) {
            setsRef.current = committedSets;
            setSets(committedSets);
            syncUserData(committedSets, foldersRef.current);
          }
          if (currentUserRef.current !== owner) return;
          setStudyWriteConflict(null);
          toast('Đã giữ các thay đổi local lên trên dữ liệu mới nhất.', {
            type: 'success', key: 'study-write-local-resolved',
          });
        } else {
          await syncPersistedSets(owner);
        }
      } catch (error) {
        if (currentUserRef.current !== owner) return;
        setStudyWriteConflict({ ownerId, code: error?.code || 'STORAGE_CONFLICT' });
        toast('Chưa thể giữ bản local vì dữ liệu lại thay đổi. Không có thay đổi nào bị ghi đè; hãy tải lại dữ liệu hoặc thử lại.', {
          type: 'error', key: 'study-write-local-conflict',
        });
      } finally {
        setStudyWriteResolving(false);
      }
      return;
    }
    if (action === 'use-stored') {
      try {
        const durableSets = await discardPendingSetJournalsAsync(ownerId);
        if (currentUserRef.current !== owner || setsRef.current !== snapshot) return;
        setsRef.current = durableSets;
        setSets(durableSets);
        failedStudyWritesRef.current.delete(ownerId);
        setStudyWriteConflict(null);
        toast('Đã dùng dữ liệu đã lưu. Các thay đổi local đang chờ đã được bỏ.', {
          type: 'info', key: 'study-write-conflict-resolved',
        });
      } catch (error) {
        toast(`Chưa thể tải dữ liệu đã lưu: ${error?.message || 'hãy thử lại.'}`, {
          type: 'error', key: 'study-write-conflict-server-error',
        });
      } finally {
        setStudyWriteResolving(false);
      }
      return;
    }
    setStudyWriteResolving(false);
  }, [studyWriteConflict, studyWriteResolving, syncPersistedSets]);

  // Journal immutable intent before yielding; cloud sync follows a durable receipt.
  const updateSets = useCallback((newSets, options = {}) => {
    const owner = currentUserRef.current;
    if (options?.restoredSetIds?.length || options?.deletedSetIds?.length) {
      syncUserData.recordRestoreIntent?.(owner?.id ?? 'guest', options);
    }
    const previousSets = setsRef.current;
    setsRef.current = newSets;
    setSets(newSets);
    const pending = scheduleSaveSetsAsync(newSets, 500, owner?.id ?? 'guest', previousSets)
      .then(async () => {
        pendingStudyWritesRef.current.delete(pending);
        if (currentUserRef.current === owner && !pendingStudyWritesRef.current.size) {
          return syncPersistedSets(owner);
        }
        return true;
      }, () => {
        pendingStudyWritesRef.current.delete(pending);
        const ownerId = String(owner?.id ?? 'guest');
        const retries = failedStudyWritesRef.current.get(ownerId) || [];
        failedStudyWritesRef.current.set(ownerId, [...retries,
          () => scheduleSaveSetsAsync(newSets, 500, ownerId, previousSets)]);
        setStudyWriteConflict({ ownerId, code: 'STORAGE_CONFLICT' });
        if (currentUserRef.current === owner) {
          toast('Không lưu được thay đổi. Dữ liệu vẫn ở màn hình này; hãy thử lại trước khi rời trang.', { type: 'error' });
        }
        return false;
      });
    pendingStudyWritesRef.current.add(pending);
    return pending;
  }, [syncPersistedSets]);

  const handleLoginSuccess = (user) => {
    sessionStorage.removeItem('explicit_logged_out');
    sessionStorage.removeItem('quizfast_pending_user');
    sessionStorage.removeItem('quizfast_pending_banner_dismissed');
    setPendingUser(null);
    const currentSets = setsRef.current || getSets();
    const currentFolders = foldersRef.current || getFolders();
    const migrated = migrateAndEnsureFolders(currentSets, currentFolders);
    foldersRef.current = migrated;
    setFolders(migrated);
    saveFolders(migrated);
    if (activeFolderId && !migrated.some((f) => f.id === activeFolderId)) {
      setActiveFolderId(null);
    }
    setCurrentUser(user);
    if (isPushNotificationSupported() && getNotificationPermissionState() === 'granted') {
      ensurePushSubscription(user?.id).catch((err) => console.warn(err));
    }
  };

  // Require login/register for member-only actions
  const requireAuth = (actionName, targetMode = 'register') => {
    window.location.href = targetMode === 'login' ? '/?auth=login' : '/?auth=register';
  };

  const handleOpenCreateSet = useCallback(() => {
    if (!currentUserRef.current) {
      requireAuth('tự tạo và lưu trữ bộ từ riêng của bạn', 'register');
      return;
    }
    setIsCreateSetOpen(true);
  }, [setIsCreateSetOpen]);

  const handleOpenCreateVocab = useCallback(() => {
    if (!currentUserRef.current) {
      requireAuth('tạo bộ từ vựng theo chủ đề với ChatGPT AI', 'register');
      return;
    }
    setIsCreateVocabOpen(true);
  }, [setIsCreateVocabOpen]);

  const handleOpenImport = useCallback(() => {
    if (!currentUserRef.current) {
      requireAuth('nhập bộ từ từ Quizlet và Google Sheets', 'register');
      return;
    }
    // Dọn dẹp trạng thái hoàn tất/thất bại cũ để tránh ImportModal vừa mở đã bị auto-close hoặc kẹt theater
    if (activeImportJob && (activeImportJob.status === 'completed' || activeImportJob.status === 'failed')) {
      setActiveImportJob(null);
    }
    if (activeBatchJob && (activeBatchJob.status === 'completed' || activeBatchJob.status === 'failed')) {
      setActiveBatchJob(null);
    }
    setIsImportOpen(true);
  }, [activeImportJob, activeBatchJob, setIsImportOpen]);

  const handleOpenCommandPalette = useCallback(() => {
    openModal(MODAL_IDS.COMMAND_PALETTE);
  }, [openModal]);

  // Filter sets by active folder (if one is selected) and RAISE scheduled sets to the very top!
  const filteredSets = useMemo(() => {
    let list = sets;
    if (activeFolderId) {
      const folder = folders.find((f) => f.id === activeFolderId);
      // Thư mục đang mở không còn tồn tại (id ma / đã bị xóa ở nơi khác):
      // bỏ qua bộ lọc thay vì trả danh sách rỗng khiến cả app tưởng như mất hết bộ.
      list = folder && Array.isArray(folder.setIds) ? sets.filter((s) => folder.setIds.includes(s.id)) : list;
    }

    if (!currentUser || !todaySchedules || todaySchedules.length === 0) {
      return list;
    }

    const scheduledMap = new Map();
    todaySchedules.forEach((sc) => {
      scheduledMap.set(sc.set_id, sc);
    });

    const scheduledList = [];
    const regularList = [];

    list.forEach((s) => {
      if (scheduledMap.has(s.id)) {
        const sc = scheduledMap.get(s.id);
        scheduledList.push({
          ...s,
          isScheduledToday: true,
          scheduleNote: sc.note,
          scheduleClass: sc.class_name,
        });
      } else {
        regularList.push(s);
      }
    });

    // Also check if any scheduled set is not in current list (e.g. system default or other sets)
    todaySchedules.forEach((sc) => {
      const existsInScheduled = scheduledList.some((s) => s.id === sc.set_id);
      if (!existsInScheduled) {
        const inAllSets = sets.find((s) => s.id === sc.set_id);
        const inDefaultSets = ALL_TEST_SETS.find((s) => s.id === sc.set_id) || DEFAULT_GUEST_SETS.find((s) => s.id === sc.set_id);
        const match = inAllSets || inDefaultSets;
        if (match) {
          scheduledList.push({
            ...match,
            isScheduledToday: true,
            scheduleNote: sc.note,
            scheduleClass: sc.class_name,
          });
        }
      }
    });

    return [...scheduledList, ...regularList];
  }, [sets, folders, activeFolderId, currentUser, todaySchedules]);

  const activeFolder = useMemo(() => {
    return folders.find((f) => f.id === activeFolderId) || null;
  }, [folders, activeFolderId]);

  const globalDueSessionCardsRef = useRef([]);
  const virtualDeckCardsRef = useRef({ __micro_sprint__: [], __weak_words__: [] });
  const [dictionaryJumpRequest, setDictionaryJumpRequest] = useState({ term: '', seq: 0 });
  const [folderJumpSeq, setFolderJumpSeq] = useState(0);
  const [feedbackJumpSeq, setFeedbackJumpSeq] = useState(0);

  const handleOpenFeedbackPage = useCallback(() => {
    if (adminViewMode === 'dashboard') {
      handleToggleAdminViewMode('student');
    }
    const alreadyOnFeedback =
      showLibrary &&
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('tab') === 'feedback';
    setShowLibrary(true);
    setFeedbackJumpSeq((seq) => seq + 1);
    historyAdapter.navigateToLibrary(alreadyOnFeedback, 'feedback', { tab: 'feedback', q: null });
  }, [adminViewMode, showLibrary]);

  const {
    activeLibrarySet,
    setActiveLibrarySet,
    clearActiveLibrarySet,
    enrolledLibrarySets,
    enrolledLibrarySetsRef,
    openLibrarySetById,
    registerActiveLibraryDetail,
  } = useLibraryStudyState({
    currentUser,
    showLibrary,
    setShowLibrary,
    setActiveMode,
    setActiveStudyMode,
  });

  const {
    dailyOwner,
    dailyNewLimit,
    todayStr,
    dailyPlan,
  } = useDailyQuotaPlan({ currentUser, sets, simulatedDate, enrolledLibrarySets });

  const streakInfo = useMemo(() => {
    const getStreakInfoFn = streakService['getStreakInfo'];
    if (typeof getStreakInfoFn === 'function') {
      try {
        return getStreakInfoFn(currentUser?.id, simulatedDate || null);
      } catch {}
    }
    const dailyCount = streakData?.cardsStudiedToday || 0;
    const dailyGoal = Math.max(1, dailyNewLimit || 20);
    return {
      currentStreak: streakData?.currentStreak || 0,
      longestStreak: streakData?.bestStreak || 0,
      freezesAvailable: streakData?.freezesAvailable || 0,
      freezeUsedToday: Boolean(streakData?.freezeUsedToday),
      dailyCount,
      dailyGoal,
      goalProgress: Math.min(100, Math.round((dailyCount / dailyGoal) * 100)),
      isDoneToday: dailyCount >= dailyGoal,
    };
  }, [streakData, currentUser?.id, simulatedDate, dailyNewLimit]);

  const weakCards = useMemo(() => {
    const getWeakCardsFn = srsEngine['getWeakCards'];
    if (typeof getWeakCardsFn === 'function') {
      try {
        const fromPersonal = getWeakCardsFn(sets, 2) || [];
        const fromLibrary = getWeakCardsFn(enrolledLibrarySets, 2) || [];
        const seen = new Set();
        const combined = [];
        for (const c of [...fromPersonal, ...fromLibrary]) {
          const k = `${c?.originSetId || c?.setId || ''}:${c?.id || c?.lemmaId || ''}`;
          if (!c || seen.has(k)) continue;
          seen.add(k);
          combined.push(c);
        }
        return combined.sort((a, b) => (b?.srs?.lapseCount || 0) - (a?.srs?.lapseCount || 0));
      } catch {}
    }
    const list = [];
    const seen = new Set();
    for (const s of Array.isArray(sets) ? sets : []) {
      for (const c of Array.isArray(s?.cards) ? s.cards : []) {
        if ((c?.srs?.lapseCount || 0) < 2) continue;
        const k = `${s.id}:${c.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push({
          ...c,
          setId: s.id,
          originSetId: s.id,
          originSetTitle: s.title || '',
        });
      }
    }
    for (const lib of Array.isArray(enrolledLibrarySets) ? enrolledLibrarySets : []) {
      for (const c of Array.isArray(lib?.cards) ? lib.cards : []) {
        if ((c?.srs?.lapseCount || 0) < 2) continue;
        const lid = c.lemmaId || c.id;
        const k = `__library__:${lid}`;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push({
          ...c,
          id: c.id || `lib:${lid}`,
          lemmaId: lid,
          isLibraryCard: true,
          setId: lib.id,
          originSetId: '__library__',
          originSetTitle: lib.title || '',
        });
      }
    }
    return list.sort((a, b) => (b?.srs?.lapseCount || 0) - (a?.srs?.lapseCount || 0));
  }, [sets, enrolledLibrarySets]);

  // Active study set (supports '__global_due__' virtual deck across personal + enrolled library sets)
  const activeSet = useMemo(() => {
    if (activeSetId === '__global_due__') {
      const setMap = new Map([...sets, ...enrolledLibrarySets].map((s) => [String(s.id), s]));
      let cards = [];
      if (globalDueSessionCardsRef.current.length > 0) {
        cards = globalDueSessionCardsRef.current
          .map((ref) => {
            const originSet = setMap.get(String(ref.setId || ref.originSetId));
            const liveCard = originSet?.cards?.find((c) => c.id === ref.id);
            if (!liveCard) return null;
            return {
              ...liveCard,
              setId: ref.setId || originSet?.id,
              originSetId: ref.originSetId,
              originSetTitle: ref.originSetTitle || originSet?.title || '',
              ...(ref.isLibraryCard ? { isLibraryCard: true, lemmaId: ref.lemmaId || liveCard.lemmaId } : {}),
            };
          })
          .filter(Boolean);
      }
      if (cards.length === 0) {
        cards = dailyPlan.dueCards;
      }
      return {
        id: '__global_due__',
        title: 'Học tất cả từ đến hạn hôm nay',
        description: 'Tổng hợp từ cần ôn và từ mới đến hạn hôm nay từ các bộ từ của bạn',
        cards,
      };
    }
    return sets.find((s) => s.id === activeSetId) || filteredSets.find((s) => s.id === activeSetId) || filteredSets[0] || sets[0] || null;
  }, [filteredSets, activeSetId, sets, enrolledLibrarySets, dailyPlan]);

  const effectiveStudySet = useMemo(() => {
    if (!showLibrary && activeLibrarySet) return activeLibrarySet;
    if (activeSetId === '__micro_sprint__' || activeSetId === '__weak_words__') {
      const setMap = new Map([...sets, ...enrolledLibrarySets].map((s) => [String(s.id), s]));
      const refs = virtualDeckCardsRef.current[activeSetId] || [];
      let cards = refs
        .map((ref) => {
          const originSet = setMap.get(String(ref.setId || ref.originSetId));
          const liveCard = originSet?.cards?.find(
            (c) => String(c.id) === String(ref.id) || (ref.lemmaId && c.lemmaId === ref.lemmaId)
          );
          if (!liveCard) return null;
          return {
            ...liveCard,
            setId: ref.setId || originSet?.id,
            originSetId: ref.originSetId,
            originSetTitle: ref.originSetTitle || originSet?.title || '',
            ...(ref.isLibraryCard ? { isLibraryCard: true, lemmaId: ref.lemmaId || liveCard.lemmaId } : {}),
          };
        })
        .filter(Boolean);
      if (activeSetId === '__micro_sprint__') {
        if (cards.length === 0) cards = dailyPlan.dueCards.slice(0, 10);
        return {
          id: '__micro_sprint__',
          title: 'Ôn nhanh 2 phút (10 từ)',
          description: '10 từ ưu tiên cao nhất giúp giữ nhịp học tập mỗi ngày',
          cards,
        };
      }
      if (cards.length === 0) cards = weakCards;
      return {
        id: '__weak_words__',
        title: 'Ôn tập từ hay quên',
        description: 'Các từ vựng bạn đã quên từ 2 lần trở lên',
        cards,
      };
    }
    return activeSet;
  }, [showLibrary, activeLibrarySet, activeSetId, sets, enrolledLibrarySets, dailyPlan, weakCards, activeSet]);

  // Auto-sync activeSetId when filteredSets changes so selection is never orphaned
  useEffect(() => {
    if (activeSetId === '__global_due__' || activeSetId === '__micro_sprint__' || activeSetId === '__weak_words__') return;
    const existsInAllSets = sets.some((s) => s.id === activeSetId);
    if (!existsInAllSets && filteredSets.length > 0) {
      setActiveId(filteredSets[0].id);
      setActiveSetId(filteredSets[0].id);
    }
  }, [filteredSets, activeSetId, sets]);

  // Student keeps their last active set (no auto-forcing activeSetId when new schedule arrives)
  // The new schedule is prominently announced via Notification Bell and can be opened with 1 click.

  // Helper cuộn màn hình lên đầu trang (chống lỗi trôi vị trí trên mobile khi mở bộ từ)
  const scrollToTop = useCallback((behavior = 'instant') => {
    if (typeof window === 'undefined') return;
    try {
      window.scrollTo({ top: 0, left: 0, behavior });
    } catch (_) {
      window.scrollTo(0, 0);
    }
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
  }, []);

  const {
    handleOpenFolders,
    handleToggleSetInFolder,
    handleCreateFolder,
    handleRenameFolder,
    handleMoveSets,
    handleRenameSet,
    handleDeleteFolder,
  } = useFolderActions({
    setsRef,
    foldersRef,
    activeFolderId,
    setActiveFolderId,
    setFolders,
    updateFolders,
    updateSets,
    setShowLibrary,
    currentUser,
    confirmDialog,
    waitForStudyWrites,
    scrollToTop,
  });

  // Switch study mode with Two-Phase Commit (persist to localStorage only after render commits)
  const handleSelectMode = useCallback(async (mode) => {
    if (!(await waitForStudyWrites())) return;
    try {
      localStorage.setItem(
        MODE_BREADCRUMB_KEY,
        JSON.stringify({ from: activeMode, to: mode, setId: activeSetId, ts: Date.now() })
      );
    } catch {}
    modeSwitchGenerationRef.current += 1;
    setActiveMode(mode);
    const navSetId = activeLibrarySet?.id || activeSetId;
    if (!showLibrary && navSetId) {
      historyAdapter.navigateToStudy(navSetId, mode, false, { isLibrarySet: Boolean(activeLibrarySet) });
    }
    scrollToTop();
  }, [activeMode, activeSetId, activeLibrarySet, showLibrary, scrollToTop, waitForStudyWrites]);

  // Phase 2 of Two-Phase Commit: only persist activeMode to localStorage and clear CrashGuard
  // after the study mode view has mounted and committed its first animation frame without crashing
  useEffect(() => {
    if (showLibrary) return;
    const currentGen = modeSwitchGenerationRef.current;
    const rafId = requestAnimationFrame(() => {
      if (modeSwitchGenerationRef.current === currentGen) {
        setActiveStudyMode(activeMode);
        clearCrashGuard();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [activeMode, activeSet?.id, showLibrary]);

  // Safe Recovery callback from StudyModeErrorBoundary (resets RAM state without full page reload)
  const handleSafeRecoveryFromBoundary = useCallback(() => {
    modeSwitchGenerationRef.current += 1;
    historyAdapter.navigateToLibrary();
    setShowLibrary(true);
    setActiveMode('learn');
    setActiveStudyMode('learn');
    setStudyBoundaryKey((k) => k + 1);
    scrollToTop();
  }, [scrollToTop]);

  // Switch set (optional preserveMode boolean)
  const handleSelectSet = useCallback(async (id, preserveMode = false) => {
    if (!(await waitForStudyWrites())) return;
    clearActiveLibrarySet();
    setActiveId(id);
    setActiveSetId(id);
    setShowLibrary(false);
    modeSwitchGenerationRef.current += 1;
    const targetMode = preserveMode ? activeMode : 'learn';
    if (!preserveMode) {
      setActiveMode('learn');
    }
    // Set focus: ensure activeFolderId contains this set so user is never locked out
    if (id && id !== '__global_due__') {
      const parentFolder = foldersRef.current?.find((f) => Array.isArray(f.setIds) && f.setIds.includes(id));
      if (parentFolder) {
        setActiveFolderId(parentFolder.id);
      }
    }
    // Single navigation owner historyAdapter: { qfView: 'study', setId: id, mode: targetMode }
    historyAdapter.navigateToStudy(id, targetMode);
    scrollToTop();
  }, [activeMode, clearActiveLibrarySet, scrollToTop, waitForStudyWrites]);

  // SPA History & Browser Back Button (Điều hướng quay lại Thư viện không văng app)
  const pendingPopStateRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePopState = (e) => {
      const state = (e && e.state !== undefined) ? e.state : (e || historyAdapter.getState());
      if (!isHydrated) {
        pendingPopStateRef.current = state;
        return;
      }
      if (e?.state && e.state.qfView === 'study' && e.state.setId) {
        if (e.state.setId === '__global_due__') {
          setActiveMode('due');
          clearActiveLibrarySet();
          setActiveStudyMode('due');
          setActiveId('__global_due__');
          setActiveSetId('__global_due__');
          setShowLibrary(false);
        } else {
          const targetSetId = state.setId;
          const currentSets = setsRef.current || [];
          const exists = currentSets.some((s) => s && s.id === targetSetId);
          if (exists && !state.isLibrarySet) {
            clearActiveLibrarySet();
            setActiveId(targetSetId);
            setActiveSetId(targetSetId);
            if (state.mode) {
              setActiveMode(state.mode);
              setActiveStudyMode(state.mode);
            }
            setShowLibrary(false);
          } else if (state.isLibrarySet || (enrolledLibrarySetsRef.current || []).some((s) => s.id === targetSetId)) {
            openLibrarySetById(targetSetId, state.mode || 'learn').then((ok) => {
              if (!ok) setShowLibrary(true);
            });
          } else {
            clearActiveLibrarySet();
            setShowLibrary(true);
          }
        }
      } else {
        clearActiveLibrarySet();
        setShowLibrary(true);
      }
      scrollToTop();
    };

    // Ensure initial library state exists in history
    historyAdapter.ensureInitialState();

    // Single navigation owner historyAdapter: route every App push/replace/pop subscription through it
    const unsubscribe = historyAdapter.subscribe((state, event) => {
      handlePopState(event || { state });
    });

    // Backward compatibility audit comments:
    // window.addEventListener('popstate', handlePopState);
    // window.removeEventListener('popstate', handlePopState);

    return () => {
      unsubscribe();
    };
  }, [isHydrated, scrollToTop, clearActiveLibrarySet]);

  useEffect(() => {
    if (isHydrated && pendingPopStateRef.current) {
      const state = pendingPopStateRef.current;
      pendingPopStateRef.current = null;
      if (state && state.qfView === 'study' && state.setId) {
        const targetSetId = state.setId;
        if (targetSetId === '__global_due__') {
          clearActiveLibrarySet();
          setActiveId('__global_due__');
          setActiveSetId('__global_due__');
          setActiveMode('due');
          setActiveStudyMode('due');
          setShowLibrary(false);
        } else {
          const currentSets = setsRef.current || [];
          if (!state.isLibrarySet && currentSets.some((s) => s && s.id === targetSetId)) {
            clearActiveLibrarySet();
            setActiveId(targetSetId);
            setActiveSetId(targetSetId);
            setShowLibrary(false);
          } else if (state.isLibrarySet || (enrolledLibrarySetsRef.current || []).some((s) => s.id === targetSetId)) {
            openLibrarySetById(targetSetId, state.mode || 'learn').then((ok) => {
              if (!ok) setShowLibrary(true);
            });
          } else {
            clearActiveLibrarySet();
            setShowLibrary(true);
          }
        }
      } else {
        clearActiveLibrarySet();
        setShowLibrary(true);
      }
    }
  }, [isHydrated, clearActiveLibrarySet, openLibrarySetById]);

  // Service Worker push notification click postMessage listener
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const handleMessage = (event) => {
      if (event.data && event.data.type === 'NOTIFICATION_OPEN_SET' && event.data.setId) {
        handleSelectSet(event.data.setId);
      }
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
  }, [handleSelectSet]);

  const currentCardIndexRef = useRef(0);

  // Track active card position across modes and notify prefetch manager (ref avoids full-App re-render per card)
  const handleCardChange = useCallback((index) => {
    currentCardIndexRef.current = index;
    audioPrefetchManager.onCardChange(index);
  }, []);

  // When user saves settings, update state and notify prefetch manager if voice changed
  const handleSaveSettings = useCallback((newSettings) => {
    setAppSettings(newSettings);
    if (newSettings) {
      audioPrefetchManager.onVoiceChange(newSettings.speechVoice, currentCardIndexRef.current, newSettings);
    }
  }, []);

  // Stable callbacks for LearnMode props (React.memo — identity must not change)
  const handleUpdateSetsFromLearn = useCallback((newSets) => {
    const owner = currentUserRef.current;
    const ownerId = String(owner?.id ?? 'guest');
    const previousSets = new Map(setsRef.current.map((set) => [String(set.id), set]));
    const changedCards = [];
    for (const set of newSets) {
      const previous = previousSets.get(String(set.id));
      if (previous === set) continue;
      const cards = new Map((previous?.cards || []).map((card) => [String(card.id), card]));
      for (const card of set.cards || []) {
        const previousSrs = cards.get(String(card.id))?.srs;
        if (previousSrs !== card.srs) changedCards.push({ set, card, previousSrs });
      }
    }
    if (!changedCards.length) {
      updateSets(newSets);
    } else {
      setsRef.current = newSets;
      setSets(newSets);
      // Each call journals the owner-scoped intent synchronously, before navigation.
      // Returned snapshots are persistence receipts, never replacements for newer RAM.
      const writes = changedCards.map(({ set, card, previousSrs }) =>
        updateCardSRSAsync(newSets, set.id, card.id, card.srs, ownerId, previousSrs));
      const pending = Promise.allSettled(writes).then(async (results) => {
        pendingStudyWritesRef.current.delete(pending);
        const saved = results.every((result) => result.status === 'fulfilled');
        if (currentUserRef.current === owner) {
          if (!saved) {
            const retries = failedStudyWritesRef.current.get(ownerId) || [];
            const failedCards = changedCards.filter((_, index) => results[index].status === 'rejected');
            failedStudyWritesRef.current.set(ownerId, [...retries, ...failedCards.map(({ set, card, previousSrs }) =>
              () => updateCardSRSAsync(newSets, set.id, card.id, card.srs, ownerId, previousSrs))]);
            setStudyWriteConflict({ ownerId, code: 'STORAGE_CONFLICT' });
            toast('Không lưu được tiến độ học. Dữ liệu vẫn ở màn hình này; đừng tải lại trang.', { type: 'error' });
          } else if (!pendingStudyWritesRef.current.size) {
            return syncPersistedSets(owner);
          }
        }
        return saved;
      });
      pendingStudyWritesRef.current.add(pending);
    }
    setStreakData(getStreakData());
  }, [updateSets, syncPersistedSets]);

  const handleOpenSettings = useCallback(() => setIsSettingsOpen(true), []);
  const handleOpenHandsFree = useCallback(() => setIsHandsFreeOpen(true), []);
  const handleSaveRecentLearned = useCallback((cards) => {
    saveRecentLearnedCards(cards);
    setRecentLearnedCards(cards);
  }, []);

  // Smart audio prefetch: initialize sliding window for the active set
  // (LearnMode tự nạp reviewQueue thực tế của chính nó; Match/Spelling/Quiz/Shadowing tự nạp deck của chính nó)
  useEffect(() => {
    if (activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz' || activeMode === 'shadowing' || activeMode === 'learn' || activeMode === 'due') return;
    if (!activeSet || !Array.isArray(activeSet.cards) || activeSet.cards.length === 0) return;
    currentCardIndexRef.current = 0;
    audioPrefetchManager.setCards(activeSet.cards);
  }, [activeSet?.id, activeMode]);

  // Preload first 2 headwords of active set and top 2 recent sets for instant audio experience (Library mode only)
  useEffect(() => {
    if (activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz' || activeMode === 'shadowing' || activeMode === 'learn' || activeMode === 'due') {
      return;
    }
    if (!Array.isArray(sets) || sets.length === 0) return;
    const timer = setTimeout(() => {
      audioPrefetchManager.prefetchRecentSets(sets, activeSet?.id, 2);
    }, 600);
    return () => clearTimeout(timer);
  }, [sets, activeSet?.id, activeMode]);

  // Synchronize full sets and activeSet to audioEngine for Cross-Deck Cascade Ripple lookahead
  useEffect(() => {
    if (typeof audioPrefetchManager.setAllSets === 'function') {
      audioPrefetchManager.setAllSets(sets, activeSet?.id);
    }
  }, [sets, activeSet?.id]);


  useGlobalShortcuts({
    hasOpenModal,
    activeSet,
    showLibrary,
    activeMode,
    handleOpenImport,
    handleOpenCreateSet,
    handleOpenCommandPalette,
  });

  const {
    handleUpdateCardIpa,
    handleToggleStar,
    handleDeleteCard,
    handleAddCard,
    handleUpdateCard,
    handleUpdateSet,
    handleImportSet,
    handleDeleteSet,
  } = useCardCrudActions({
    activeSet: effectiveStudySet,
    sets,
    setsRef,
    folders,
    foldersRef,
    activeSetId,
    setActiveId,
    setActiveFolderId,
    updateSets,
    updateFolders,
    setFolders,
    currentUser,
    confirmDialog,
  });

  const {
    handleStartImportJob,
    handleStartBatchImport,
    handleCancelBatchImport,
    handleCancelImportJob,
    handleDismissImportToast,
    handleLearnNowImported,
  } = useBackgroundImportQueue({
    activeImportJob,
    setActiveImportJob,
    setActiveBatchJob,
    batchAbortControllerRef,
    setsRef,
    foldersRef,
    setSets,
    setFolders,
    setActiveId,
    setActiveFolderId,
    currentUserRef,
    setIsDailyGreetingOpen,
    setActiveMode,
    setShowLibrary,
    handleImportSet,
    handleSelectSet,
    greetingDismissedKey,
  });

  const handleRestoreSets = (restoredSets) => {
    const restoredSetIds = (restoredSets || []).map((s) => s?.id).filter(Boolean);
    restoredSetIds.forEach((id) => unmarkDeletedSetId(id, currentUser?.id));
    updateSets(restoredSets, { restoredSetIds });
    if (restoredSets.length > 0) {
      setActiveId(restoredSets[0].id);
      setActiveSetId(restoredSets[0].id);
    }
  };

  const handleRestoreBackup = (backupData) => {
    if (!backupData || typeof backupData !== 'object') return;
    if (backupData.sets && Array.isArray(backupData.sets) && backupData.sets.length > 0) handleRestoreSets(backupData.sets);
    if (backupData.folders && Array.isArray(backupData.folders)) {
      const restoredFolderIds = backupData.folders.map((f) => f?.id).filter(Boolean);
      restoredFolderIds.forEach((id) => unmarkDeletedFolderId(id, currentUser?.id));
      updateFolders(backupData.folders, { restoredFolderIds });
    }
    if (backupData.settings && typeof backupData.settings === 'object' && Object.keys(backupData.settings).length > 0) {
      handleSaveSettings(backupData.settings);
      saveAppSettings(backupData.settings);
    }
  };

  // Account-wide plan: review cards plus new cards capped by today's remaining quota.
  const { dueSets, totalDueCards, topDueSet } = dailyPlan;

  // Onboarding nhắc học:
  // - Trong app đã cài đặt (PWA standalone trên Android/iOS): nếu quyền thông báo chưa cấp/chặn (permission === 'default'),
  //   ưu tiên hỏi user để nhận thông báo ôn tập đúng giờ.
  // - Trên mobile web: hỏi sau đăng nhập 1 lần duy nhất cho mỗi account nếu permission === 'default'.
  useEffect(() => {
    if (!isPushNotificationSupported()) return;

    const perm = getNotificationPermissionState();
    if (perm !== 'default') return;

    try {
      if (sessionStorage.getItem('quizfast_push_dismissed_session') === '1') return;
    } catch {}

    // 1. Trong ứng dụng PWA standalone đã cài đặt (Android / iOS):
    if (isRunningAsInstalledApp()) {
      setIsPushOnboardOpen(true);
      return;
    }

    // 2. Trên mobile web thông thường sau khi đăng nhập:
    if (isMobileDevice() && currentUser?.id && !hasCompletedPushOnboarding(currentUser.id)) {
      setIsPushOnboardOpen(true);
    }
  }, [currentUser?.id]);

  const handlePushOnboardDone = () => {
    if (currentUser?.id) {
      markPushOnboardingDone(currentUser.id);
    }
    try {
      sessionStorage.setItem('quizfast_push_dismissed_session', '1');
    } catch {}
    setIsPushOnboardOpen(false);
  };

  // Onboarding: Trợ giúp luôn truy cập được qua icon '?' ở Header, không tự động bung đè màn hình
  const greetingVisible = Boolean(currentUser && isDailyGreetingOpen && dueSets.length > 0 && !isVoiceOnboardOpen && !isPushOnboardOpen);

  const handleCloseHelp = () => {
    setIsHelpOpen(false);
    markHelpSeen();
  };

  // Tự động đánh dấu đã dùng app khi mở hoặc học trong PWA standalone
  useEffect(() => {
    if (isRunningAsInstalledApp()) {
      markAppUsed();
    }
  }, [activeMode]);

  // Điều phối thời điểm hiển thị thẻ cài đặt PWA: hiển thị khi vào app, ẩn khi đang chơi mini-game (quiz/match/spelling/shadowing) hoặc có modal đang mở
  const isGameModeActive = activeMode === 'match' || activeMode === 'quiz' || activeMode === 'spelling' || activeMode === 'shadowing';
  const isStudyActive = !showLibrary;
  const hasOtherModalsOpen = hasOpenModal();

  const [canShowInstallCard, setCanShowInstallCard] = useState(false);
  useEffect(() => {
    if (isGameModeActive || greetingVisible || isVoiceOnboardOpen || isPushOnboardOpen || isHelpOpen) {
      setCanShowInstallCard(false);
      return;
    }
    if (isStudyActive || hasOtherModalsOpen) {
      setCanShowInstallCard(false);
      return;
    }
    const timer = setTimeout(() => {
      setCanShowInstallCard(true);
    }, 500);
    return () => clearTimeout(timer);
  }, [isGameModeActive, greetingVisible, isVoiceOnboardOpen, isPushOnboardOpen, isHelpOpen, isStudyActive, hasOtherModalsOpen]);

  // Active set due cards also follow the account-wide new-card allocation.
  const activeSetDueCards = useMemo(() => {
    const targetSet = effectiveStudySet;
    if (!targetSet || !Array.isArray(targetSet.cards)) return [];
    if (targetSet.id === '__global_due__') return targetSet.cards;
    const plannedIds = new Set(
      dailyPlan.dueCards
        .filter((card) => String(card.originSetId) === String(targetSet.id) || String(card.setId) === String(targetSet.id))
        .map((card) => String(card.id))
    );
    return getDueCards(targetSet.cards, todayStr).filter((card) => plannedIds.has(String(card.id)));
  }, [effectiveStudySet, todayStr, dailyPlan]);

  const activeSetSRSStats = useMemo(() => {
    return {
      dueCount: activeSetDueCards.length,
      totalCards: effectiveStudySet?.cards?.length || 0,
    };
  }, [activeSetDueCards, effectiveStudySet]);

  const openLibrarySetByIdRef = useRef(openLibrarySetById);
  openLibrarySetByIdRef.current = openLibrarySetById;

  const handleStartSetDue = useCallback((targetSetId) => {
    const targetLib = (enrolledLibrarySetsRef.current || []).find((s) => String(s.id) === String(targetSetId));
    if (targetLib) {
      openLibrarySetByIdRef.current(targetLib.id, 'due');
      historyAdapter.navigateToStudy(targetLib.id, 'due', false, { isLibrarySet: true });
      try {
        sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
      } catch {}
      setIsDailyGreetingOpen(false);
      closeModal(MODAL_IDS.DAILY_DUE_GREETING);
      scrollToTop();
      return;
    }
    clearActiveLibrarySet();
    if (targetSetId && targetSetId !== activeSetId) {
      setActiveId(targetSetId);
      setActiveSetId(targetSetId);
      const parentFolder = foldersRef.current?.find((f) => Array.isArray(f.setIds) && f.setIds.includes(targetSetId));
      setActiveFolderId(parentFolder ? parentFolder.id : null);
    }
    setShowLibrary(false);
    setActiveMode('due');
    setActiveStudyMode('due');
    const targetId = targetSetId || activeSetId;
    // Single navigation owner historyAdapter: { qfView: 'study', setId: targetId, mode: 'due' }
    historyAdapter.navigateToStudy(targetId, 'due');
    try {
      sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
    } catch {}
    setIsDailyGreetingOpen(false);
    closeModal(MODAL_IDS.DAILY_DUE_GREETING);
    scrollToTop();
  }, [activeSetId, clearActiveLibrarySet, closeModal, scrollToTop]);

  const handleStartGlobalDue = useCallback(() => {
    const dueCards = getDailyStudyPlan(setsRef.current, todayStr, dailyNewLimit, {
      enrolledLibrarySets: enrolledLibrarySetsRef.current || [],
    }).dueCards;
    if (dueCards.length === 0) {
      toast('Hôm nay không còn từ vựng nào đến hạn cần ôn!', { type: 'info' });
      return;
    }
    globalDueSessionCardsRef.current = dueCards.map((c) => ({
      id: c.id,
      setId: c.setId,
      originSetId: c.originSetId,
      originSetTitle: c.originSetTitle,
      isLibraryCard: Boolean(c.isLibraryCard),
      lemmaId: c.lemmaId || null,
    }));
    clearActiveLibrarySet();
    setActiveId('__global_due__');
    setShowLibrary(false);
    setActiveMode('due');
    setActiveStudyMode('due');
    // Single navigation owner historyAdapter: { qfView: 'study', setId: '__global_due__', mode: 'due' }
    historyAdapter.navigateToStudy('__global_due__', 'due');
    try {
      sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
    } catch {}
    setIsDailyGreetingOpen(false);
    closeModal(MODAL_IDS.DAILY_DUE_GREETING);
    scrollToTop();
  }, [todayStr, dailyNewLimit, clearActiveLibrarySet, closeModal, scrollToTop]);

  const handleStartMicroSprint = useCallback(() => {
    const dueCards = getDailyStudyPlan(setsRef.current, todayStr, dailyNewLimit, {
      enrolledLibrarySets: enrolledLibrarySetsRef.current || [],
    }).dueCards;
    if (!dueCards || dueCards.length === 0) {
      toast('Hôm nay không còn từ vựng nào đến hạn để ôn nhanh!', { type: 'info' });
      return;
    }
    let sprintCards = [];
    const buildMicroSprintCardsFn = srsEngine['buildMicroSprintCards'];
    if (typeof buildMicroSprintCardsFn === 'function') {
      try {
        sprintCards = buildMicroSprintCardsFn(dueCards, 10) || [];
      } catch {
        sprintCards = [];
      }
    }
    if (sprintCards.length === 0) {
      sprintCards = [...dueCards]
        .sort((a, b) => {
          const lapseDiff = (b?.srs?.lapseCount || 0) - (a?.srs?.lapseCount || 0);
          if (lapseDiff !== 0) return lapseDiff;
          const aReviewed = Boolean(a?.srs?.lastReviewedDate || (a?.srs?.stage || 0) > 0);
          const bReviewed = Boolean(b?.srs?.lastReviewedDate || (b?.srs?.stage || 0) > 0);
          if (aReviewed !== bReviewed) return aReviewed ? -1 : 1;
          return String(a?.srs?.dueDate || '').localeCompare(String(b?.srs?.dueDate || ''));
        })
        .slice(0, 10);
    }
    try {
      localStorage.removeItem('quizlet_study_session___micro_sprint__');
    } catch {}
    virtualDeckCardsRef.current.__micro_sprint__ = sprintCards.map((c) => ({
      id: c.id,
      setId: c.setId,
      originSetId: c.originSetId,
      originSetTitle: c.originSetTitle,
      isLibraryCard: Boolean(c.isLibraryCard),
      lemmaId: c.lemmaId || null,
    }));
    clearActiveLibrarySet();
    setActiveId('__micro_sprint__');
    setShowLibrary(false);
    setActiveMode('learn');
    setActiveStudyMode('learn');
    setStudyBoundaryKey((k) => k + 1);
    historyAdapter.navigateToStudy('__micro_sprint__', 'learn');
    try {
      sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
    } catch {}
    setIsDailyGreetingOpen(false);
    closeModal(MODAL_IDS.DAILY_DUE_GREETING);
    scrollToTop();
  }, [todayStr, dailyNewLimit, clearActiveLibrarySet, closeModal, scrollToTop]);

  const handleStartWeakWords = useCallback(() => {
    const sourceWeak = weakCards;
    if (!sourceWeak || sourceWeak.length === 0) {
      toast('Tuyệt vời! Hiện chưa có từ nào bạn quên từ 2 lần trở lên.', { type: 'info' });
      return;
    }
    try {
      localStorage.removeItem('quizlet_study_session___weak_words__');
    } catch {}
    virtualDeckCardsRef.current.__weak_words__ = sourceWeak.map((c) => ({
      id: c.id,
      setId: c.setId,
      originSetId: c.originSetId,
      originSetTitle: c.originSetTitle,
      isLibraryCard: Boolean(c.isLibraryCard),
      lemmaId: c.lemmaId || null,
    }));
    clearActiveLibrarySet();
    setActiveId('__weak_words__');
    setShowLibrary(false);
    setActiveMode('learn');
    setActiveStudyMode('learn');
    setStudyBoundaryKey((k) => k + 1);
    historyAdapter.navigateToStudy('__weak_words__', 'learn');
    try {
      sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
    } catch {}
    setIsDailyGreetingOpen(false);
    closeModal(MODAL_IDS.DAILY_DUE_GREETING);
    scrollToTop();
  }, [weakCards, clearActiveLibrarySet, closeModal, scrollToTop]);

  const handleLookupDictionaryFromPalette = useCallback((word) => {
    const clean = String(word || '').trim();
    if (!clean) return;
    clearActiveLibrarySet();
    setShowLibrary(true);
    const targetPath = `/tu-dien/${encodeURIComponent(clean)}`;
    historyAdapter.replaceUrl(targetPath, { qfView: 'library', qfSubView: 'dictionary' });
    setDictionaryJumpRequest((prev) => ({ term: clean, seq: prev.seq + 1 }));
    scrollToTop();
  }, [clearActiveLibrarySet, scrollToTop]);

  const handleSelectFolderFromPalette = useCallback((folderId) => {
    clearActiveLibrarySet();
    setActiveFolderId(folderId || null);
    setShowLibrary(true);
    setFolderJumpSeq((s) => s + 1);
    scrollToTop();
  }, [clearActiveLibrarySet, scrollToTop]);

  const handleOpenShadowing = useCallback(() => {
    if (!effectiveStudySet || !Array.isArray(effectiveStudySet.cards) || effectiveStudySet.cards.length === 0) {
      toast('Hãy mở một bộ từ có thẻ từ vựng để bắt đầu luyện nói.', { type: 'info' });
      return;
    }
    if (showLibrary) {
      setShowLibrary(false);
    }
    handleSelectMode('shadowing');
  }, [effectiveStudySet, showLibrary, handleSelectMode]);

  const handleSelectLibrarySetFromPalette = useCallback((libSet) => {
    if (!libSet?.id) return;
    openLibrarySetByIdRef.current(libSet.id, 'learn').then((ok) => {
      if (ok) {
        historyAdapter.navigateToStudy(libSet.id, 'learn', false, { isLibrarySet: true });
        scrollToTop();
      }
    });
  }, [scrollToTop]);

  const handleForkLibrarySet = useCallback((forkedSet) => {
    if (!forkedSet || !forkedSet.id) return;
    const nextSets = [forkedSet, ...setsRef.current.filter((s) => s.id !== forkedSet.id)];
    updateSets(nextSets);
    const currentFolders = Array.isArray(foldersRef.current) ? foldersRef.current : [];
    const targetFolder =
      (activeFolderId && currentFolders.find((f) => f.id === activeFolderId)) ||
      currentFolders.find((f) => f.id === DEFAULT_FOLDER_ID || f.isDefault) ||
      currentFolders[0] ||
      null;
    if (targetFolder) {
      const nextFolders = assignSetToFolder(currentFolders, targetFolder.id, forkedSet.id);
      updateFolders(nextFolders);
    }
    handleSelectSet(forkedSet.id, false);
  }, [updateSets, updateFolders, activeFolderId, handleSelectSet]);

  const handleStudyToggleStar = useCallback((cardId, originSetId = null) => {
    const matchCard = (c) => (
      String(c.id) === String(cardId)
      && (originSetId == null
        || String(c.originSetId ?? '') === String(originSetId)
        || String(c.setId ?? '') === String(originSetId))
    );
    const target = (effectiveStudySet?.cards || []).find(matchCard)
      || (effectiveStudySet?.cards || []).find((c) => String(c.id) === String(cardId))
      || (activeLibrarySet?.cards || []).find((c) => String(c.id) === String(cardId));
    if ((target?.isLibraryCard || target?.originSetId === '__library__') && target?.lemmaId) {
      const previousStarred = Boolean(target.isStarred);
      const nextStarred = !previousStarred;
      setActiveLibrarySet((prev) => prev ? {
        ...prev,
        cards: prev.cards.map((c) => c.id === cardId ? { ...c, isStarred: nextStarred } : c),
      } : prev);
      const starUserId = String(currentUserRef.current?.id ?? 'guest');
      toggleLemmaStar({
        userId: starUserId,
        lemmaId: target.lemmaId,
        starred: nextStarred,
      }).catch(() => {
        setActiveLibrarySet((prev) => prev ? {
          ...prev,
          cards: prev.cards.map((c) => c.id === cardId ? { ...c, isStarred: previousStarred } : c),
        } : prev);
        toast('Không lưu được đánh dấu sao lên máy chủ.', { type: 'error' });
      });
      return;
    }
    handleToggleStar(cardId, originSetId ?? target?.originSetId ?? target?.setId ?? null);
  }, [effectiveStudySet, activeLibrarySet, setActiveLibrarySet, handleToggleStar]);

  const handleReadOnlyLibraryEditToast = useCallback(() => {
    toast('Bộ từ hệ thống chỉ đọc — hãy bấm "Tạo bản sao cá nhân" nếu muốn tự chỉnh sửa.', { type: 'info' });
  }, []);

  const handleReadOnlyLibraryAddToast = useCallback(() => {
    toast('Bộ từ hệ thống chỉ đọc — hãy bấm "Tạo bản sao cá nhân" nếu muốn tự thêm thẻ.', { type: 'info' });
  }, []);

  useEffect(() => {
    const merged = async event => {
      if (String(event.detail.userId) !== String(currentUser?.id)) return;
      const {sets:nextSets,folders:nextFolders}=event.detail;
      const previousSets = setsRef.current;
      try {
        await saveSetsAsync(nextSets, currentUser.id, previousSets);
      } catch {
        toast('Không lưu được dữ liệu đồng bộ. Vui lòng thử lại.', { type: 'error' });
        return;
      }
      if (String(currentUserRef.current?.id) !== String(currentUser.id)) return;
      if (setsRef.current !== previousSets) return;
      setsRef.current=nextSets;foldersRef.current=nextFolders;
      setSets(nextSets);setFolders(nextFolders);
      saveFolders(nextFolders,currentUser.id);
    };
    window.addEventListener('sync:merged',merged);
    return () => window.removeEventListener('sync:merged',merged);
  },[currentUser?.id]);

  useEffect(() => {
    if (!extensionLaunch || extensionLaunchHandled.current || !currentUser || libraryReadyUserId !== currentUser.id) return;
    extensionLaunchHandled.current=true;
    if(extensionLaunch.kind==='today') {
      setIsDailyGreetingOpen(true);
      openModal(MODAL_IDS.DAILY_DUE_GREETING);
    } else {
      const set=setsRef.current.find(s=>s.id===extensionLaunch.setId);
      if(set) {
        clearActiveLibrarySet();
        setActiveId(set.id);setActiveSetId(set.id);setShowLibrary(false);
        setActiveMode('learn');setActiveStudyMode('learn');
        sessionStorage.setItem(greetingDismissedKey(currentUser.id),'true');setIsDailyGreetingOpen(false);
        scrollToTop();
      } else toast('Bộ từ không có trong tài khoản đang đăng nhập hoặc đã bị xoá.',{type:'error'});
    }
    const url=new URL(window.location.href);
    for(const key of ['source','study','review','open_set']) url.searchParams.delete(key);
    historyAdapter.replaceUrl(url.pathname+url.search+url.hash, historyAdapter.getState() || window.history.state);
  },[extensionLaunch,currentUser,libraryReadyUserId,setIsDailyGreetingOpen,scrollToTop,openModal,clearActiveLibrarySet]);

  const startupGreetingEvaluatedRef = useRef(false);
  const startupGreetingOwnerRef = useRef(currentUser?.id ?? null);
  if (startupGreetingOwnerRef.current !== (currentUser?.id ?? null)) {
    startupGreetingOwnerRef.current = currentUser?.id ?? null;
    startupGreetingEvaluatedRef.current = false;
  }

  const onboardingEvaluatedOwnerRef = useRef(null);

  useEffect(() => {
    if (!isHydrated || !showLibrary || extensionLaunch) return;
    if (currentUser?.role === 'admin' && adminViewMode === 'dashboard') return;
    if (onboardingEvaluatedOwnerRef.current === learningOwner) return;

    let cancelled = false;
    loadStudyPreferences(learningOwner)
      .then(() => {
        if (cancelled) return;
        onboardingEvaluatedOwnerRef.current = learningOwner;
        setLearningProfile(getLearningProfile(learningOwner));
        setOnboardingCheckedOwner(learningOwner);
        if (shouldShowOnboardingGuide(learningOwner)) {
          openModal(MODAL_IDS.ONBOARDING_GUIDE, { initialPhase: 'goal' });
        }
      })
      .catch(() => {
        if (cancelled) return;
        onboardingEvaluatedOwnerRef.current = learningOwner;
        setOnboardingCheckedOwner(learningOwner);
        if (shouldShowOnboardingGuide(learningOwner)) {
          openModal(MODAL_IDS.ONBOARDING_GUIDE, { initialPhase: 'goal' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isHydrated, showLibrary, extensionLaunch, currentUser?.role, adminViewMode, learningOwner, openModal]);

  useEffect(() => {
    if (!currentUser || !isHydrated || startupGreetingEvaluatedRef.current) return;
    if (showLibrary && onboardingCheckedOwner !== learningOwner) return;
    if (extensionLaunch) return;
    if (isOnboardingGuideOpen || shouldShowOnboardingGuide(learningOwner)) return;
    startupGreetingEvaluatedRef.current = true;

    let greetingDismissed = false;
    try {
      greetingDismissed = Boolean(sessionStorage.getItem(greetingDismissedKey(currentUser.id)));
    } catch {}

    // Priority 30: Daily Due Greeting
    if (!greetingDismissed && dueSets.length > 0 && !isVoiceOnboardOpen && !isPushOnboardOpen) {
      setIsDailyGreetingOpen(true);
      openModal(MODAL_IDS.DAILY_DUE_GREETING);
      return;
    }

    // Priority 10: Voice Onboarding
    let voiceSelected = false;
    try {
      voiceSelected = Boolean(localStorage.getItem('quizfast_user_voice_selected'));
    } catch {}

    if (!voiceSelected && !isPushOnboardOpen) {
      openModal(MODAL_IDS.VOICE_ONBOARDING);
    }
  }, [currentUser, isHydrated, showLibrary, onboardingCheckedOwner, extensionLaunch, dueSets.length, isVoiceOnboardOpen, isPushOnboardOpen, isOnboardingGuideOpen, learningOwner, openModal]);

  const handleCloseDailyGreeting = useCallback(() => {
    try {
      sessionStorage.setItem(greetingDismissedKey(currentUser?.id), 'true');
    } catch {}
    setIsDailyGreetingOpen(false);
    closeModal(MODAL_IDS.DAILY_DUE_GREETING);
  }, [closeModal, currentUser?.id]);

  const modalProps = useMemo(() => ({
    [MODAL_IDS.CREATE_SET]: {
      onSaveSet: handleImportSet,
      onCreateFolder: handleCreateFolder,
      onOpenSettings: () => setIsSettingsOpen(true),
      folders,
      sets,
      activeFolderId,
    },
    [MODAL_IDS.CREATE_VOCAB]: {
      onSaveSet: handleImportSet,
      folders,
      activeFolderId,
      onCreateFolder: handleCreateFolder,
    },
    [MODAL_IDS.IMPORT]: {
      onImportSet: handleImportSet,
      onOpenSettings: () => setIsSettingsOpen(true),
      folders,
      sets,
      activeFolderId,
      onCreateFolder: handleCreateFolder,
      activeImportJob: activeBatchJob || activeImportJob,
      onStartImportJob: handleStartImportJob,
      onStartBatchImport: handleStartBatchImport,
      /* onStartBatchImport={handleStartBatchImport} */
      onCancelImportJob: handleCancelImportJob,
      onClose: () => setIsImportOpen(false),
    },
    [MODAL_IDS.SETTINGS]: {
      sets,
      activeSetId: activeSet?.id,
      folders,
      currentUser,
      onRestoreBackup: handleRestoreBackup,
      onRestoreSets: handleRestoreSets,
      onSaveSettings: handleSaveSettings,
      onOpenHelp: () => {
        openModal(MODAL_IDS.HELP);
        closeModal(MODAL_IDS.SETTINGS);
      },
      onOpenOnboardingGuide: (phase = 'goal') => {
        handleOpenOnboardingGuide(phase);
        closeModal(MODAL_IDS.SETTINGS);
      },
    },
    [MODAL_IDS.DAILY_DUE_GREETING]: {
      dueSets,
      topDueSet,
      totalDueCount: totalDueCards,
      dailyNewLimit,
      introducedToday: dailyPlan.introducedToday,
      streakData,
      totalSetsCount: sets.length,
      weakCardsCount: weakCards.length,
      onStartSetDue: handleStartSetDue,
      onStartGlobalDue: handleStartGlobalDue,
      onStartMicroSprint: handleStartMicroSprint,
      onStartWeakWords: handleStartWeakWords,
      onClose: handleCloseDailyGreeting,
    },
    [MODAL_IDS.HELP]: {
      onSelectMode: (mode) => {
        handleSelectMode(mode);
        handleCloseHelp();
      },
      onOpenOnboardingGuide: (phase = 'goal') => {
        handleOpenOnboardingGuide(phase);
        handleCloseHelp();
      },
      onOpenFeedback: () => {
        openModal(MODAL_IDS.FEEDBACK);
        handleCloseHelp();
      },
    },
    [MODAL_IDS.ONBOARDING_GUIDE]: {
      initialProfile: learningProfile,
      onSaveProfile: handleSaveLearningProfile,
      onDismiss: handleDismissOnboardingGuide,
      onClose: () => handleDismissOnboardingGuide({ permanent: false }),
      onSelectTrack: handleJumpRecommendedTrack,
    },
    [MODAL_IDS.VOICE_ONBOARDING]: {
      onClose: () => {
        try {
          if (!localStorage.getItem('quizfast_user_voice_selected')) {
            localStorage.setItem('quizfast_user_voice_selected', 'dismissed');
          }
        } catch {}
        closeModal(MODAL_IDS.VOICE_ONBOARDING);
      },
    },
    [MODAL_IDS.REMINDER_ONBOARDING]: {
      onDone: handlePushOnboardDone,
    },
    [MODAL_IDS.ADMIN]: {
      onUsersUpdated: (pendingCount) => setPendingUsersCount(pendingCount),
      sets,
      simulatedDate,
      onSetSimulatedDate: handleSetSimulatedDate,
      onSchedulesUpdated: loadTodaySchedules,
    },
    [MODAL_IDS.FEEDBACK]: {
      initialContext: feedbackContext,
    },
    [MODAL_IDS.HANDS_FREE]: {
      cards: effectiveStudySet?.cards?.length
        ? effectiveStudySet.cards
        : (sets.find((s) => s?.cards?.length)?.cards || enrolledLibrarySets.find((s) => s?.cards?.length)?.cards || []),
      title: effectiveStudySet?.title
        ? `Rảnh tay: ${effectiveStudySet.title}`
        : 'Luyện nghe Rảnh tay',
    },
    [MODAL_IDS.ANALYTICS]: {
      sets,
      streakData,
      user: currentUser,
    },
    [MODAL_IDS.COMMAND_PALETTE]: {
      folders,
      sets,
      enrolledLibrarySets,
      theme,
      dueCount: totalDueCards,
      weakCardsCount: weakCards.length,
      hasActiveSet: !showLibrary && Boolean(effectiveStudySet?.cards?.length),
      onSelectSet: handleSelectSet,
      onSelectLibrarySet: handleSelectLibrarySetFromPalette,
      onSelectFolder: handleSelectFolderFromPalette,
      onLookupDictionary: handleLookupDictionaryFromPalette,
      onOpenShadowing: handleOpenShadowing,
      onOpenHandsFree: handleOpenHandsFree,
      onStartMicroSprint: handleStartMicroSprint,
      onStartWeakWords: handleStartWeakWords,
      onOpenAnalytics: () => setIsAnalyticsOpen(true),
      onOpenCreateSet: handleOpenCreateSet,
      onOpenImport: handleOpenImport,
      onToggleTheme: handleToggleTheme,
    },
  }), [
    handleImportSet, handleCreateFolder, setIsSettingsOpen, folders, sets, enrolledLibrarySets, activeFolderId,
    activeBatchJob, activeImportJob, handleStartImportJob, handleStartBatchImport, handleCancelImportJob,
    activeSet, effectiveStudySet, showLibrary, currentUser, handleRestoreBackup, handleRestoreSets, handleSaveSettings,
    dueSets, topDueSet, totalDueCards, weakCards.length, dailyNewLimit, dailyPlan.introducedToday, streakData,
    handleStartSetDue, handleStartGlobalDue, handleStartMicroSprint, handleStartWeakWords,
    handleCloseDailyGreeting, closeModal, openModal,
    handleSelectMode, handleSelectSet, handleSelectLibrarySetFromPalette, handleSelectFolderFromPalette,
    handleLookupDictionaryFromPalette, handleOpenShadowing, handleOpenHandsFree, setIsAnalyticsOpen, handleOpenCreateSet,
    handleOpenImport, handleToggleTheme, theme,
    handlePushOnboardDone, simulatedDate, handleSetSimulatedDate, loadTodaySchedules, feedbackContext,
    learningProfile, handleSaveLearningProfile, handleDismissOnboardingGuide, handleJumpRecommendedTrack, handleOpenOnboardingGuide
  ]);

  return (
      <HydrationGate isHydrated={isHydrated}>
      <div className="app-layout">
      <Header
        sets={filteredSets}
        activeSetId={activeSet?.id}
        hideSetSelector={showLibrary || isGameModeActive}
        isStudyActive={!showLibrary}
        onSelectSet={handleSelectSet}
        onOpenLibrary={handleOpenFolders}
        onOpenCreateSet={handleOpenCreateSet}
        onOpenCreateVocab={handleOpenCreateVocab}
        onOpenImport={handleOpenImport}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenHelp={() => setIsHelpOpen(true)}
        folders={folders}
        activeFolderId={activeFolderId}
        onOpenFolders={handleOpenFolders}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        user={currentUser}
        pendingUsersCount={pendingUsersCount}
        streakCount={streakData.currentStreak}
        streakInfo={streakInfo}
        dueSets={dueSets}
        topDueSet={topDueSet}
        totalDueCount={totalDueCards}
        todaySchedules={todaySchedules}
        simulatedDate={simulatedDate}
        onSetSimulatedDate={handleSetSimulatedDate}
        onStartSetDue={handleStartSetDue}
        onStartGlobalDue={handleStartGlobalDue}
        onOpenDailyDueModal={() => { setIsDailyGreetingOpen(true); openModal(MODAL_IDS.DAILY_DUE_GREETING); }}
        onOpenAuth={() => {
          window.location.href = '/?auth=login';
        }}
        adminViewMode={adminViewMode}
        onToggleAdminViewMode={handleToggleAdminViewMode}
        onOpenAdmin={() => handleToggleAdminViewMode('dashboard')}
        onOpenFeedback={handleOpenFeedbackPage}
        onOpenAnalytics={() => setIsAnalyticsOpen(true)}
        onOpenCommandPalette={handleOpenCommandPalette}
        onLogout={handleLogout}
        onToggleSidebar={showLibrary && adminViewMode !== 'dashboard' ? handleToggleSidebar : null}
        isSidebarCollapsed={showLibrary && adminViewMode !== 'dashboard' ? isSidebarCollapsed : false}
      />

      <main className={`main-content ${showLibrary ? 'has-dashboard' : 'study-view-active'}`}>
        {currentUser && currentUser.role === 'admin' && adminViewMode === 'dashboard' ? (
          <ErrorBoundary>
            <Suspense fallback={null}>
              <AdminWorkspace
                sets={sets}
                simulatedDate={simulatedDate}
                onSetSimulatedDate={handleSetSimulatedDate}
                onSchedulesUpdated={loadTodaySchedules}
                onUsersUpdated={(pendingCount) => setPendingUsersCount(pendingCount)}
                onSwitchToStudentView={() => handleToggleAdminViewMode('student')}
              />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <>
            <AppStatusBanners
              simulatedDate={simulatedDate}
              onClearSimulatedDate={() => handleSetSimulatedDate('')}
              currentUser={currentUser}
              pendingUser={pendingUser}
              isPendingBannerDismissed={isPendingBannerDismissed}
              isCheckingApproval={isCheckingApproval}
              onCheckPendingApproval={handleCheckPendingApproval}
              onDismissPendingBanner={handleDismissPendingBanner}
              isGuestBannerDismissed={isGuestBannerDismissed}
              activeMode={activeMode}
              onDismissGuestBanner={handleDismissGuestBanner}
            />


            {/* Set Overview Title & Actions (Only shown inside Study View, hidden on Home Dashboard) */}
            {!showLibrary && (
              <div className="study-set-header-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 auto' }}>
                  <button
                    type="button"
                    className="btn btn-icon study-back-btn"
                    onClick={handleOpenFolders}
                    title="Về Thư viện / Trang chủ"
                    aria-label="Về Thư viện"
                    style={{
                      width: 40,
                      height: 40,
                      minWidth: 40,
                      minHeight: 40,
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'var(--bg-secondary)',
                      border: '1px solid var(--border-color)',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                      flexShrink: 0,
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <h1
                    className="study-set-title"
                    style={{
                      fontSize: 22,
                      fontWeight: 800,
                      color: 'var(--text-primary)',
                      letterSpacing: '-0.4px',
                      margin: 0,
                      paddingTop: 4,
                      paddingBottom: 4,
                      lineHeight: 1.4,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={effectiveStudySet?.title || activeSet?.title}
                  >
                    {effectiveStudySet?.title || activeSet?.title}
                  </h1>
                </div>
                <div className="study-mobile-quick-actions">
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost study-mobile-action-btn study-mobile-search-btn"
                    onClick={handleOpenCommandPalette}
                    title="Tìm nhanh & Bảng lệnh"
                    aria-label="Tìm nhanh & Bảng lệnh"
                  >
                    <Search size={18} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost study-mobile-action-btn study-mobile-theme-btn"
                    onClick={handleToggleTheme}
                    title={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
                    aria-label="Chuyển đổi giao diện Sáng / Tối"
                  >
                    {theme === 'dark' ? <Sun size={18} color="#ffcd1f" /> : <Moon size={18} color="var(--accent-blue)" />}
                  </button>
                </div>
              </div>
            )}

            {/* Mode Navigation Tabs (Học & Ôn tập / Ghép thẻ / Chính tả) */}
            {showLibrary ? (
              <CatalogWorkspace
                folders={folders}
                sets={sets}
                activeSetId={activeSet?.id}
                activeFolderId={activeFolderId}
                learningProfile={learningProfile}
                trackJumpRequest={trackJumpRequest}
                onOpenOnboardingGuide={handleOpenOnboardingGuide}
                onOpenFeedback={() => handleOpenFeedback()}
                onOpenSet={(id, mode) => {
                  const targetFolder = folders.find((f) => (f.setIds || []).includes(id));
                  if (targetFolder) setActiveFolderId(targetFolder.id);
                  if (mode) {
                    setActiveMode(mode);
                    setActiveStudyMode(mode);
                  }
                  handleSelectSet(id, Boolean(mode));
                }}
                onStartLibraryStudy={(hydratedSet) => {
                  if (!hydratedSet) return;
                  registerActiveLibraryDetail(hydratedSet);
                  setActiveMode('learn');
                  setShowLibrary(false);
                  historyAdapter.navigateToStudy(hydratedSet.id, 'learn', false, { isLibrarySet: true });
                  scrollToTop();
                }}
                onForkLibrarySet={handleForkLibrarySet}
                dictionaryJumpRequest={dictionaryJumpRequest}
                folderJumpSeq={folderJumpSeq}
                feedbackJumpSeq={feedbackJumpSeq}
                dueCardsCount={totalDueCards}
                weakCardsCount={weakCards.length}
                onStartMicroSprint={handleStartMicroSprint}
                onStartWeakWords={handleStartWeakWords}
                onOpenAuth={(returnPath) => {
                  const target = returnPath
                    ? `/?auth=login&returnUrl=${encodeURIComponent(returnPath)}`
                    : '/?auth=login';
                  window.location.href = target;
                }}
                onOpenFolder={setActiveFolderId}
                onClearFolderFilter={() => setActiveFolderId(null)}
                onToggleSetInFolder={handleToggleSetInFolder}
                onCreateFolder={handleCreateFolder}
                onRenameFolder={handleRenameFolder}
                onDeleteFolder={handleDeleteFolder}
                onMoveSets={handleMoveSets}
                onDeleteSet={handleDeleteSet}
                onRenameSet={handleRenameSet}
                onCreateSet={handleOpenCreateSet}
                onOpenCreateVocab={handleOpenCreateVocab}
                onOpenImport={handleOpenImport}
                onUpdateSet={handleUpdateSet}
                onOpenNotifications={() => setIsDailyGreetingOpen(true)}
                currentUser={currentUser}
                isSidebarCollapsed={isSidebarCollapsed}
              />
            ) : (
              <StudyModeStage
                activeSet={effectiveStudySet}
                activeMode={activeMode}
                activeSetSRSStats={activeSetSRSStats}
                studyBoundaryKey={studyBoundaryKey}
                dailyOwner={dailyOwner}
                sets={sets}
                enrolledLibrarySets={enrolledLibrarySets}
                todayStr={todayStr}
                dailyNewLimit={dailyNewLimit}
                currentUser={currentUser}
                appSettings={appSettings}
                recentLearnedCards={recentLearnedCards}
                onSelectMode={handleSelectMode}
                onSafeRecoveryFromBoundary={handleSafeRecoveryFromBoundary}
                onSelectSet={handleSelectSet}
                onStartSetDue={handleStartSetDue}
                onUpdateSetsFromLearn={handleUpdateSetsFromLearn}
                onUpdateSet={handleUpdateSet}
                onToggleStar={handleStudyToggleStar}
                onCardChange={handleCardChange}
                onUpdateCardIpa={handleUpdateCardIpa}
                onDeleteCard={activeLibrarySet ? handleReadOnlyLibraryEditToast : handleDeleteCard}
                onAddCard={activeLibrarySet ? handleReadOnlyLibraryAddToast : handleAddCard}
                onUpdateCard={activeLibrarySet ? handleReadOnlyLibraryEditToast : handleUpdateCard}
                onOpenSettings={handleOpenSettings}
                onOpenFeedback={handleOpenFeedback}
                onOpenHandsFree={handleOpenHandsFree}
                onSaveRecentLearned={handleSaveRecentLearned}
              />
            )}
      </>
    )}
    <BatchFillPill />
  </main>

      {/* Centralized Modal Manager & Dialog Stack (Phase 1) */}
      <DialogStack
        activeModals={activeModals}
        closeModal={closeModal}
        closeTopModal={closeTopModal}
        modalProps={modalProps}
      />

      {(activeBatchJob || activeImportJob) && (
        <Suspense fallback={null}>
          <BackgroundImportWidget
            job={activeBatchJob || activeImportJob}
            onOpenModal={handleOpenImport}
            onCancelJob={activeBatchJob ? handleCancelBatchImport : handleCancelImportJob}
            onDismissToast={handleDismissImportToast}
            onLearnNow={handleLearnNowImported}
          />
        </Suspense>
      )}

      {canShowInstallCard && (
        <Suspense fallback={null}>
          <InstallAppCard userId={currentUser?.id} />
        </Suspense>
      )}

      <ToastStack />
      {studyWriteConflict && studyWriteConflict.ownerId === String(currentUser?.id ?? 'guest') && (
        <div className="study-write-conflict-banner" role="alert">
          <strong>Đang có xung đột dữ liệu học tập.</strong>
          <span>{studyWriteConflict.recoveredCount
            ? `Đã tìm thấy ${studyWriteConflict.recoveredCount} thay đổi local chưa đồng bộ từ phiên trước. Giữ local sẽ ghi đè các trường đang xung đột.`
            : 'Thay đổi local đang được giữ lại. Chọn cách xử lý để tiếp tục.'}
            {getActiveStorageSource() !== 'indexedDB' && ' Bộ nhớ trên máy tạm thời chưa đọc được; chưa thể chọn bản đã lưu.'}</span>
          <div className="study-write-conflict-actions">
            <button type="button" disabled={studyWriteResolving} onClick={() => resolveStudyWriteConflict('retry-local')}>Giữ local, ghi đè chỗ xung đột</button>
            <button type="button" disabled={studyWriteResolving || getActiveStorageSource() !== 'indexedDB'} onClick={() => resolveStudyWriteConflict('use-stored')}>Bỏ bản local, dùng bản đã lưu</button>
          </div>
        </div>
      )}
    </div>
  </HydrationGate>
  );
}
