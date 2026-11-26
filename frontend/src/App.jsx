import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import Header from './components/Header';
import LibraryHome from './components/LibraryHome';
import LearnMode from './components/LearnMode';
import ModeNavigation from './components/ModeNavigation';
import MatchMode from './components/MatchMode';
import SpellingMode from './components/SpellingMode';
import QuizMode from './components/QuizMode';
import { getQuizletImportStatus, cancelQuizletImport, fetchTodaySchedules, enqueueQuizletImport, pollQuizletImportUntilDone, fetchBatchPhonetics } from './services/api';
import {
  getSets,
  DEFAULT_GUEST_SETS,
  ALL_TEST_SETS,
  getActiveSetId,
  setActiveSetId,
  getActiveStudyMode,
  setActiveStudyMode,
  getAppSettings,
  saveAppSettings,
  getFolders,
  saveFolders,
  getDeletedFolderIds,
  addDeletedFolderId,
  unmarkDeletedFolderId,
  getDeletedSetIds,
  addDeletedSetId,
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
  checkApprovalStatus,
} from './services/auth';
import { detachPushSubscriptionOnLogout } from './services/pushNotification';
import { parseExtensionLaunch } from './services/extensionLaunch';
import { audioPrefetchManager } from './services/audioPrefetchManager';
import { kokoroClient } from './services/kokoroClient';
import { getSRSStats, getTodayDateString, isCardDue, getDueCards, getDailyStudyPlan } from './services/srsEngine';
import { getDailyNewLimit, loadStudyPreferences } from './services/studyPreferences';
import { getStreakData } from './services/streakService';
import { assignSetToFolder, createFolder, updateFolder, deleteFolder, removeSetFromFolder, migrateAndEnsureFolders, deleteFolderSafe } from './services/exportFolderEngine';
import { parseCardTerm } from './services/termParser';
import { Clock, Calendar, Shield, Sparkles, Rocket, X, Trash2, RefreshCw, ArrowLeft, LogOut } from 'lucide-react';
import ErrorBoundary, {
  SAFE_MODE_KEY,
  MODE_BREADCRUMB_KEY,
  clearCrashGuard,
} from './components/ErrorBoundary';
import StudyModeErrorBoundary from './components/StudyModeErrorBoundary';
import HydrationGate from './components/HydrationGate';
import ToastStack from './components/ToastStack';
import { toast } from './services/toast';
import { BatchFillPill } from './hooks/useBatchFillJob';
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
  const [sets, setSets] = useState(() => getSets());
  const [activeSetId, setActiveId] = useState(() => getActiveSetId());
  const [activeMode, setActiveMode] = useState(() => (isBootingInSafeMode ? 'learn' : getActiveStudyMode()));
  const [appSettings, setAppSettings] = useState(() => getAppSettings());
  const [folders, setFolders] = useState(() => {
    const loaded = getFolders();
    const initialSets = getSets();
    return migrateAndEnsureFolders(initialSets, loaded);
  });
  const [activeFolderId, setActiveFolderId] = useState(() => {
    const loaded = getFolders();
    const initialSets = getSets();
    const migrated = migrateAndEnsureFolders(initialSets, loaded);
    const initialActiveSetId = getActiveSetId(initialSets);
    if (initialActiveSetId) {
      const parentFolder = migrated.find((f) => Array.isArray(f.setIds) && f.setIds.includes(initialActiveSetId));
      if (parentFolder) return parentFolder.id;
    }
    return null;
  });
  const [showLibrary, setShowLibrary] = useState(() => {
    if (isBootingInSafeMode) return true;
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.get('open_set') || params.get('set') || params.get('set_id')) {
          return false;
        }
      }
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('quizfast_in_study_view_v1') === '1') {
        return false;
      }
    } catch {}
    return true;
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

  const handleToggleSidebar = () => {
    setIsSidebarCollapsed((prev) => !prev);
  };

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
              if (loadedSettings.useLocalKokoroTTS && kokoroClient && typeof kokoroClient.preloadIfCached === 'function') {
                kokoroClient.preloadIfCached().catch(() => {});
              }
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

  // Pending user state (for users registered but waiting for admin approval)
  const [pendingUser, setPendingUser] = useState(() => {
    try {
      const raw = sessionStorage.getItem('quizfast_pending_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [isPendingBannerDismissed, setIsPendingBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('quizfast_pending_banner_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const [isGuestBannerDismissed, setIsGuestBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('quizfast_guest_banner_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const handleRegisterPending = (pendingData) => {
    setPendingUser(pendingData);
    setIsPendingBannerDismissed(false);
    try {
      sessionStorage.removeItem('quizfast_pending_banner_dismissed');
    } catch {}
  };

  const [isCheckingApproval, setIsCheckingApproval] = useState(false);

  const handleCheckPendingApproval = useCallback(async (silent = false) => {
    if (!pendingUser?.username || currentUserRef.current) return;
    if (!silent) setIsCheckingApproval(true);
    try {
      const status = await checkApprovalStatus(pendingUser.username);
      if (status && status.is_approved) {
        sessionStorage.removeItem('quizfast_pending_user');
        sessionStorage.removeItem('quizfast_pending_banner_dismissed');
        const approvedUsername = pendingUser.username;
        setPendingUser(null);
        toast(`🎉 Tài khoản @${approvedUsername} đã được duyệt! Vui lòng đăng nhập để bắt đầu.`, {
          type: 'success',
          key: 'approved-ready',
        });
        window.location.href = `/?auth=login&username=${encodeURIComponent(approvedUsername)}`;
      } else if (!silent) {
        toast('Tài khoản của bạn vẫn đang chờ Quản trị viên phê duyệt.', {
          type: 'info',
          key: 'approval-pending',
        });
      }
    } catch {
      if (!silent) {
        toast('Không thể kiểm tra trạng thái duyệt lúc này. Vui lòng thử lại sau.', {
          type: 'error',
          key: 'approval-err',
        });
      }
    } finally {
      if (!silent) setIsCheckingApproval(false);
    }
  }, [pendingUser]);

  // Tự động kiểm tra nhẹ khi học viên quay lại tab
  useEffect(() => {
    if (!pendingUser?.username || currentUser) return;
    const onFocus = () => {
      handleCheckPendingApproval(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [pendingUser?.username, currentUser, handleCheckPendingApproval]);

  const handleDismissPendingBanner = () => {
    setIsPendingBannerDismissed(true);
    try {
      sessionStorage.setItem('quizfast_pending_banner_dismissed', 'true');
    } catch {}
  };

  const handleDismissGuestBanner = () => {
    setIsGuestBannerDismissed(true);
    try {
      sessionStorage.setItem('quizfast_guest_banner_dismissed', 'true');
    } catch {}
  };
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

  const handleLogout = useCallback((options = { redirect: true }) => {
    // Ticket 04: Chụp token & owner trước khi xóa phiên để gỡ push subscription của thiết bị hiện tại (tránh vòng import auth↔push)
    const capturedToken = getAuthToken();
    const capturedUserId = getCurrentUser()?.id ?? null;
    detachPushSubscriptionOnLogout({
      token: capturedToken,
      userId: capturedUserId,
      timeoutMs: 1500,
    }).catch(() => {});

    // C2: Gọi backend logout để thu hồi token trước khi xóa localStorage
    if (options?.redirect !== false) {
      logout().catch((e) => console.error('Logout failed:', e));
    }
    try {
      sessionStorage.setItem('explicit_logged_out', 'true');
      sessionStorage.removeItem('quizfast_in_study_view_v1');
    } catch {}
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

  // Bắt buộc đăng nhập tại /home: Chưa đăng nhập tự động đẩy về trang chủ và mở form đăng nhập
  useEffect(() => {
    try {
      const token = localStorage.getItem('quizfast_token_v1');
      const user = localStorage.getItem('quizfast_user_v1');
      if (!token || !user) {
        const returnUrl = extensionLaunch ? `&returnUrl=${encodeURIComponent(window.location.pathname + window.location.search)}` : '';
        window.location.replace('/?auth=login' + returnUrl);
      }
    } catch {
      window.location.replace('/?auth=login');
    }
  }, []);

  // Lắng nghe sự kiện phiên hết hạn từ các API request ngầm (401)
  useEffect(() => {
    const onAuthExpired = () => {
      handleLogout({ redirect: false });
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
        console.warn('Library bootstrap warning:', bootstrapError);
        toast('Không đồng bộ được học phần mẫu; dữ liệu tài khoản vẫn được tải.', {
          type: 'warning',
          key: 'library-bootstrap',
        });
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
        // nhưng vẫn kiểm tra phòng hờ nếu máy có học phần local chưa kịp sync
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
            'set-kokoro-trial',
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
      .catch((err) => {
        if (err?.status === 401) {
          // TH1: Phiên đăng nhập hết hạn -> Đăng xuất và tự động chuyển về trang đăng nhập
          handleLogout({ redirect: false });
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
        } else if (err?.status >= 500) {
          // TH3 / TH6: Máy chủ gián đoạn hoặc Render cold start
          toast(`Máy chủ đang khởi động hoặc tạm thời gián đoạn (mã ${err.status}). Dữ liệu trên máy vẫn an toàn.`, {
            type: 'error',
            key: 'fetch-user-server',
          });
        } else {
          toast('Không tải được dữ liệu từ đám mây. Dữ liệu trên máy vẫn an toàn — thử lại sau.', {
            type: 'error',
            key: 'fetch-user',
          });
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
  // tránh hiện chuỗi ngày học của người dùng trước trên cùng trình duyệt.
  useEffect(() => {
    setStreakData(getStreakData(currentUser?.id));
  }, [currentUser?.id]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Save folders when changed & sync to server
  const updateFolders = useCallback((newFolders) => {
    foldersRef.current = newFolders;
    setFolders(newFolders);
    saveFolders(newFolders);
    if (currentUserRef.current) {
      syncUserData(setsRef.current, newFolders);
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
      if (owner) syncUserData(committedSets, foldersRef.current);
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
  const updateSets = useCallback((newSets) => {
    const owner = currentUserRef.current;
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

  const handleOpenCreateSet = () => {
    if (!currentUserRef.current) {
      requireAuth('tự tạo và lưu trữ học phần riêng của bạn', 'register');
      return;
    }
    setIsCreateSetOpen(true);
  };

  const handleOpenCreateVocab = () => {
    if (!currentUserRef.current) {
      requireAuth('tạo bộ từ vựng theo chủ đề với ChatGPT AI', 'register');
      return;
    }
    setIsCreateVocabOpen(true);
  };

  const handleOpenImport = () => {
    if (!currentUserRef.current) {
      requireAuth('nhập học phần từ Quizlet và Google Sheets', 'register');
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
  };

  const handleOpenFolders = async () => {
    if (!(await waitForStudyWrites())) return;
    // Nút "Thư mục" trên header: mở giao diện duyệt/chọn kiểu explorer (màn Thư viện)
    historyAdapter.navigateToLibrary();
    setShowLibrary(true);
    scrollToTop();
  };

  const handleToggleSetInFolder = useCallback(async (folderId, setId) => {
    const target = foldersRef.current.find((f) => f.id === folderId);
    if (!target) return;
    const has = (target.setIds || []).includes(setId);
    if (has) {
      const targetSet = setsRef.current.find((s) => s.id === setId);
      const setName = targetSet?.title || 'bộ từ này';
      const ok = await confirmDialog({
        title: 'Gỡ khỏi thư mục',
        message: `Bạn có chắc muốn gỡ "${setName}" khỏi thư mục "${target.name}" không?\n(Bộ từ vẫn được giữ nguyên trong thư viện của bạn).`,
        confirmLabel: 'Gỡ',
      });
      if (!ok) return;
    }
    updateFolders(
      has
        ? removeSetFromFolder(foldersRef.current, folderId, setId)
        : assignSetToFolder(foldersRef.current, folderId, setId)
    );
  }, [updateFolders, confirmDialog]);

  const handleCreateFolder = useCallback((name) => {
    if (!name || !name.trim()) return null;
    const updated = createFolder(foldersRef.current, { name: name.trim() });
    updateFolders(updated);
    const created = updated[updated.length - 1];
    if (created) setActiveFolderId(created.id);
    return created || null;
  }, [updateFolders]);

  const handleRenameFolder = useCallback((folderId, name) => {
    if (!name || !name.trim()) return;
    updateFolders(updateFolder(foldersRef.current, folderId, { name: name.trim() }));
  }, [updateFolders]);

  const handleMoveSets = useCallback((setIds, targetFolderId, sourceFolderId) => {
    const idSet = new Set((setIds || []).map(String));
    const updated = foldersRef.current.map((f) => {
      if (f.id === sourceFolderId) {
        return { ...f, setIds: (f.setIds || []).filter((id) => !idSet.has(String(id))) };
      }
      if (f.id === targetFolderId) {
        return { ...f, setIds: Array.from(new Set([...(f.setIds || []), ...setIds])) };
      }
      return f;
    });
    updateFolders(updated);
  }, [updateFolders]);

  const handleRenameSet = useCallback((setId, newTitle) => {
    if (!newTitle || !newTitle.trim()) return;
    const trimmed = newTitle.trim();
    const updated = setsRef.current.map((s) => (s.id === setId ? { ...s, title: trimmed } : s));
    updateSets(updated);
    toast(`Đã đổi tên học phần thành "${trimmed}"`, { type: 'success' });
  }, [updateSets]);

  const handleDeleteFolder = useCallback((folderId) => {
    const snapshot = { sets: setsRef.current, folders: foldersRef.current, activeFolderId };
    addDeletedFolderId(folderId);
    const newFolders = deleteFolderSafe(foldersRef.current, folderId, setsRef.current);
    foldersRef.current = newFolders;
    setFolders(newFolders);
    saveFolders(newFolders);
    if (currentUser) {
      syncUserData(setsRef.current, newFolders, { immediate: true, deletedFolderIds: [folderId] });
    }
    const newActive = activeFolderId === folderId ? (newFolders[0]?.id || null) : activeFolderId;
    setActiveFolderId(newActive);
    toast('Đã xóa thư mục. Các học phần bên trong vẫn được giữ nguyên.', {
      type: 'info',
      duration: 10000,
      action: {
        label: 'Hoàn tác',
        onClick: () => {
          unmarkDeletedFolderId(folderId);
          foldersRef.current = snapshot.folders;
          setFolders(snapshot.folders);
          saveFolders(snapshot.folders);
          setActiveFolderId(snapshot.activeFolderId);
          if (currentUser) syncUserData(snapshot.sets, snapshot.folders, { immediate: true, restoredFolderIds: [folderId] });
        },
      },
    });
  }, [activeFolderId, currentUser, syncUserData]);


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

  // Account-scoped daily new-card limit: cached per owner, refreshed from the API on account change.
  // State is owner-tagged so the first render for a new account reads that account's cache
  // synchronously, before passive effects run (never inherits the previous account's limit).
  const dailyOwner = String(currentUser?.id ?? 'guest');
  const [dailyPreference, setDailyPreference] = useState(() => ({
    owner: dailyOwner,
    dailyNewLimit: getDailyNewLimit(dailyOwner),
  }));
  const dailyOwnerRef = useRef(dailyOwner);
  dailyOwnerRef.current = dailyOwner;
  const dailyNewLimit = dailyPreference.owner === dailyOwner
    ? dailyPreference.dailyNewLimit
    : getDailyNewLimit(dailyOwner);

  // Today (VN) must roll over while the app stays open; simulated date still wins for tests.
  const [actualToday, setActualToday] = useState(() => getTodayDateString());
  useEffect(() => {
    let timer;
    const scheduleNextMinute = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setActualToday(getTodayDateString());
        scheduleNextMinute();
      }, 60000 - (Date.now() % 60000) + 50);
    };
    const refresh = () => {
      setActualToday(getTodayDateString());
      scheduleNextMinute();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    scheduleNextMinute();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
  const todayStr = simulatedDate || actualToday;

  // Declared before activeSet: the global virtual deck reads the same account-wide plan.
  const dailyPlan = useMemo(
    () => getDailyStudyPlan(sets, todayStr, dailyNewLimit),
    [sets, todayStr, dailyNewLimit]
  );

  useEffect(() => {
    dailyOwnerRef.current = dailyOwner;
    setDailyPreference({ owner: dailyOwner, dailyNewLimit: getDailyNewLimit(dailyOwner) });
    let cancelled = false;
    loadStudyPreferences(dailyOwner)
      .then((prefs) => {
        if (!cancelled && dailyOwnerRef.current === dailyOwner) {
          setDailyPreference({ owner: dailyOwner, dailyNewLimit: prefs.dailyNewLimit });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [dailyOwner]);

  useEffect(() => {
    const applyPreference = (userId, value) => {
      if (String(userId) !== dailyOwnerRef.current) return;
      if (String(getCurrentUser()?.id ?? 'guest') !== dailyOwnerRef.current) return;
      if (!Number.isInteger(value) || value < 0 || value > 200) return;
      setDailyPreference({ owner: dailyOwnerRef.current, dailyNewLimit: value });
    };
    const onPreferences = (event) => applyPreference(event.detail?.userId, event.detail?.dailyNewLimit);
    const onStorage = (event) => {
      const prefix = 'quizfast_daily_new_limit__';
      if (typeof event.key !== 'string' || !event.key.startsWith(prefix)) return;
      const owner = event.key.slice(prefix.length);
      if (owner !== dailyOwnerRef.current) return;
      applyPreference(owner, event.newValue === null ? getDailyNewLimit(owner) : Number(event.newValue));
    };
    window.addEventListener('study:preferences', onPreferences);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('study:preferences', onPreferences);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Active study set (supports '__global_due__' virtual deck across all sets)
  const activeSet = useMemo(() => {
    if (activeSetId === '__global_due__') {
      const setMap = new Map(sets.map((s) => [s.id, s]));
      let cards = [];
      if (globalDueSessionCardsRef.current.length > 0) {
        cards = globalDueSessionCardsRef.current
          .map((ref) => {
            const originSet = setMap.get(ref.originSetId);
            const liveCard = originSet?.cards?.find((c) => c.id === ref.id);
            if (!liveCard) return null;
            return {
              ...liveCard,
              originSetId: ref.originSetId,
              originSetTitle: ref.originSetTitle || originSet?.title || '',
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
        description: 'Tổng hợp từ cần ôn và từ mới đến hạn hôm nay từ các học phần của bạn',
        cards,
      };
    }
    return sets.find((s) => s.id === activeSetId) || filteredSets.find((s) => s.id === activeSetId) || filteredSets[0] || sets[0] || null;
  }, [filteredSets, activeSetId, sets, dailyPlan]);

  // Auto-sync activeSetId when filteredSets changes so selection is never orphaned
  useEffect(() => {
    if (activeSetId === '__global_due__') return;
    const existsInAllSets = sets.some((s) => s.id === activeSetId);
    if (!existsInAllSets && filteredSets.length > 0) {
      setActiveId(filteredSets[0].id);
      setActiveSetId(filteredSets[0].id);
    }
  }, [filteredSets, activeSetId, sets]);

  // Student keeps their last active set (no auto-forcing activeSetId when new schedule arrives)
  // The new schedule is prominently announced via Notification Bell and can be opened with 1 click.

  // Helper cuộn màn hình lên đầu trang (chống lỗi trôi vị trí trên mobile khi mở học phần)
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
    if (!showLibrary && activeSetId) {
      historyAdapter.navigateToStudy(activeSetId, mode, false);
    }
    scrollToTop();
  }, [activeMode, activeSetId, showLibrary, scrollToTop, waitForStudyWrites]);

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
  }, [activeMode, scrollToTop, waitForStudyWrites]);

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
          setActiveStudyMode('due');
          setActiveId('__global_due__');
          setActiveSetId('__global_due__');
          setShowLibrary(false);
        } else {
          const targetSetId = state.setId;
          const currentSets = setsRef.current || [];
          const exists = currentSets.some((s) => s && s.id === targetSetId);
          if (exists) {
            setActiveId(targetSetId);
            setActiveSetId(targetSetId);
            if (state.mode) {
              setActiveMode(state.mode);
              setActiveStudyMode(state.mode);
            }
            setShowLibrary(false);
          } else {
            setShowLibrary(true);
          }
        }
      } else {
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
  }, [isHydrated, scrollToTop]);

  useEffect(() => {
    if (isHydrated && pendingPopStateRef.current) {
      const state = pendingPopStateRef.current;
      pendingPopStateRef.current = null;
      if (state && state.qfView === 'study' && state.setId) {
        const targetSetId = state.setId;
        if (targetSetId === '__global_due__') {
          setActiveId('__global_due__');
          setActiveSetId('__global_due__');
          setActiveMode('due');
          setActiveStudyMode('due');
          setShowLibrary(false);
        } else {
          const currentSets = setsRef.current || [];
          if (currentSets.some((s) => s && s.id === targetSetId)) {
            setActiveId(targetSetId);
            setActiveSetId(targetSetId);
            setShowLibrary(false);
          } else {
            setShowLibrary(true);
          }
        }
      } else {
        setShowLibrary(true);
      }
    }
  }, [isHydrated]);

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

  const [currentCardIndex, setCurrentCardIndex] = useState(0);

  // Track active card position across modes and notify prefetch manager
  const handleCardChange = useCallback((index) => {
    setCurrentCardIndex(index);
    audioPrefetchManager.onCardChange(index);
  }, []);

  // When user saves settings, update state and notify prefetch manager if voice changed
  const handleSaveSettings = (newSettings) => {
    setAppSettings(newSettings);
    if (newSettings) {
      audioPrefetchManager.onVoiceChange(newSettings.speechVoice, currentCardIndex, newSettings);
    }
  };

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
  // (LearnMode tự nạp reviewQueue thực tế của chính nó; Match/Spelling/Quiz tự nạp deck của chính nó)
  useEffect(() => {
    if (activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz' || activeMode === 'learn' || activeMode === 'due') return;
    if (!activeSet || !Array.isArray(activeSet.cards) || activeSet.cards.length === 0) return;
    setCurrentCardIndex(0);
    audioPrefetchManager.setCards(activeSet.cards);
  }, [activeSet?.id, activeMode]);

  // Preload first 2 headwords of active set and top 2 recent sets for instant audio experience (Library mode only)
  useEffect(() => {
    if (activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz' || activeMode === 'learn' || activeMode === 'due') {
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


  // Update a single card's IPA on-demand
  const handleUpdateCardIpa = useCallback((cardId, ipa) => {
    if (!activeSet) return;
    const targetCard = activeSet.cards?.find((c) => c.id === cardId);
    const targetSetId = targetCard?.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).map((c) => (c.id === cardId ? { ...c, ipa } : c)) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  // Global shortcut: Alt+I opens Import Modal, Alt+N opens Create Set Modal
  useEffect(() => {
    const handleKeyDown = (e) => {
      // 1. Do not trigger if typing in any form input or contentEditable
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable ||
        e.target.closest?.('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }

      // 2. Do not trigger if any modal or overlay dialog is open (in state or DOM)
      if (
        hasOpenModal() ||
        Boolean(document.querySelector('.daily-due-greeting-modal, .modal-backdrop, .modal-dialog, [role="dialog"], .raised-dialog'))
      ) {
        return;
      }

      // 3. Do not trigger if in active mini-game study mode (where keys might be used for game interaction)
      if (activeSet && !showLibrary && (activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz')) {
        return;
      }

      // 4. Require Alt key (Alt+I for Import, Alt+N for Create Set)
      // Check both e.code ('KeyI', 'KeyN') and e.key to support macOS Option key dead-keys
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const isI = e.code === 'KeyI' || e.key === 'i' || e.key === 'I';
        const isN = e.code === 'KeyN' || e.key === 'n' || e.key === 'N';
        if (isI) {
          e.preventDefault();
          handleOpenImport();
        } else if (isN) {
          e.preventDefault();
          handleOpenCreateSet();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasOpenModal, activeSet, showLibrary, activeMode, handleOpenImport, handleOpenCreateSet]);

  const handleToggleStar = useCallback((cardId) => {
    if (!activeSet) return;
    const targetCard = activeSet.cards?.find((c) => c.id === cardId);
    const targetSetId = targetCard?.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).map((c) => (c.id === cardId ? { ...c, isStarred: !c.isStarred } : c)) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleDeleteCard = useCallback((cardId) => {
    if (!activeSet) return;
    const targetCard = activeSet.cards?.find((c) => c.id === cardId);
    const targetSetId = targetCard?.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).filter((c) => c.id !== cardId) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleAddCard = useCallback((newCard) => {
    if (!activeSet || activeSet.id === '__global_due__') return;
    const updatedCards = [...activeSet.cards, newCard];
    const updatedSets = sets.map((s) =>
      s.id === activeSet.id ? { ...s, cards: updatedCards } : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleUpdateCard = useCallback((updatedCard) => {
    if (!activeSet || !updatedCard) return;
    const targetSetId = updatedCard.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).map((c) => (c.id === updatedCard.id ? { ...c, ...updatedCard } : c)) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleUpdateSet = useCallback((updatedSet) => {
    if (!updatedSet || !updatedSet.id) return;
    const current = setsRef.current || sets;
    const updatedSets = current.map((s) => (s.id === updatedSet.id ? updatedSet : s));
    updateSets(updatedSets);
  }, [sets, updateSets]);

  const handleImportSet = useCallback((newSetOrSets, targetFolderId = null) => {
    const toAdd = Array.isArray(newSetOrSets) ? newSetOrSets : [newSetOrSets];
    if (toAdd.length === 0) return;
    const currentSets = setsRef.current;
    const toAddIds = new Set(toAdd.map((s) => s.id));
    const updatedSets = [...toAdd, ...currentSets.filter((s) => !toAddIds.has(s.id))];
    updateSets(updatedSets);
    setActiveId(toAdd[0].id);
    setActiveSetId(toAdd[0].id);

    if (targetFolderId) {
      let currentFolders = foldersRef.current;
      toAdd.forEach((s) => {
        currentFolders = assignSetToFolder(currentFolders, targetFolderId, s.id);
      });
      // Chỉ chuyển thư mục đang mở khi thư mục đích TỒN TẠI thật. Nhận phải id
      // thư mục ma sẽ làm filteredSets rỗng và màn hình học hiện bộ trống,
      // dù bộ vừa lưu hoàn toàn đúng.
      if (currentFolders.some((f) => f.id === targetFolderId)) {
        updateFolders(currentFolders);
        setActiveFolderId(targetFolderId);
      }
    }
  }, [updateSets, updateFolders]);

  const handleDeleteSet = async (setId) => {
    const targetSet = sets.find((s) => s.id === setId) || (activeSet?.id === setId ? activeSet : null);
    if (!targetSet) return false;
    const isGuestDefault = DEFAULT_GUEST_SETS.some((s) => s.id === targetSet.id);
    const confirmMsg = isGuestDefault
      ? `Bạn có chắc muốn ẩn học phần mẫu "${targetSet.title}" khỏi danh sách hiển thị không?`
      : `Bạn có chắc chắn muốn xóa bộ từ này không?\n\n"${targetSet.title}" (${targetSet.cards?.length || 0} thẻ)\nMọi từ vựng và tiến độ học sẽ bị xóa hoàn toàn và không thể khôi phục.`;

    const ok = await confirmDialog({
      title: isGuestDefault ? 'Ẩn học phần mẫu' : 'Xóa bộ từ',
      message: confirmMsg,
      confirmLabel: isGuestDefault ? 'Ẩn' : 'Xóa vĩnh viễn',
    });
    if (!ok) return false;

    const remainingSets = sets.filter((s) => s.id !== targetSet.id);
    const updatedFolders = folders.map((f) => ({
      ...f,
      setIds: Array.isArray(f.setIds) ? f.setIds.filter((id) => id !== targetSet.id) : [],
    }));

    // Track deleted set id so guest/admin auto-inject never resurrects it
    try {
      addDeletedSetId(targetSet.id, currentUser?.id);
    } catch {}

    if (!(await updateSets(remainingSets))) return false;
    setFolders(updatedFolders);
    saveFolders(updatedFolders);
    if (currentUser) {
      syncUserData(remainingSets, updatedFolders);
    }

    if (activeSetId === targetSet.id) {
      const nextId = remainingSets[0]?.id || '';
      setActiveId(nextId);
      setActiveSetId(nextId);
    }
    toast(`Đã xóa bộ từ "${targetSet.title}"`, { type: 'info' });
    return true;
  };

  const handleDeleteActiveSet = () => {
    if (activeSet) {
      handleDeleteSet(activeSet.id);
    }
  };

  const playSuccessChime = useCallback(() => {
    try {
      const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtxClass) return;
      const audioCtx = new AudioCtxClass();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, audioCtx.currentTime); // C5
      osc.frequency.setValueAtTime(659.25, audioCtx.currentTime + 0.12); // E5
      osc.frequency.setValueAtTime(783.99, audioCtx.currentTime + 0.24); // G5
      gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.55);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const safeClose = () => {
        try {
          Promise.resolve(audioCtx.close?.()).catch(() => {});
        } catch (_) {}
      };
      osc.onended = safeClose;
      setTimeout(safeClose, 800);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.55);
    } catch {
      // Audio autoplay policy fallback
    }
  }, []);

  // Background polling for Quizlet Import Queue
  useEffect(() => {
    if (!activeImportJob || !activeImportJob.job_id) return;
    const { status, job_id } = activeImportJob;
    if (status !== 'queued' && status !== 'processing') return;

    let isSubscribed = true;
    const interval = setInterval(async () => {
      try {
        const data = await getQuizletImportStatus(job_id);
        if (!isSubscribed) return;

        if (data.status === 'completed') {
          clearInterval(interval);
          playSuccessChime();

          const result = data.result || {};
          const importedTerms = result.terms || [];
          const newCards = importedTerms.map((t, idx) => {
            const parsed = parseCardTerm(t.term);
            const headword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || t.term);
            const example = t.example || parsed.exampleText || '';
            return {
              id: `c-${Date.now()}-${idx}`,
              term: headword,
              definition: t.definition,
              ipa: t.ipa || '',
              example,
              example_vi: t.example_vi || '',
              isStarred: false,
            };
          });

          const newSetId = 'set-' + Date.now();
          const finalTitle = activeImportJob.customTitle || result.title || 'Học phần Quizlet mới';
          const singleQid = result.quizlet_id || (activeImportJob.url && activeImportJob.url.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)/)?.[1]);
          const newSet = {
            id: newSetId,
            title: finalTitle,
            description: activeImportJob.customDesc || '',
            quizletUrl: activeImportJob.url || undefined,
            quizletId: singleQid || undefined,
            createdAt: new Date().toISOString(),
            cards: newCards,
          };

          handleImportSet(newSet, activeImportJob.folder_id || null);

          setActiveImportJob((prev) => ({
            ...prev,
            ...data,
            newSetId: newSetId,
          }));

          // Trigger Web Notification if allowed (dùng tag để tránh dồn ứ thông báo)
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('🎉 Nhập Quizlet hoàn tất!', {
              body: `Học phần "${finalTitle}" (${newCards.length} từ) đã sẵn sàng để học.`,
              tag: 'quizfast-single-import',
            });
          }

          // Tránh popup greeting chào hỏi đập vào mặt ngay sau khi vừa nạp học phần
          try {
            sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
          } catch {}
          setIsDailyGreetingOpen(false);
        } else if (data.status === 'failed') {
          clearInterval(interval);
          setActiveImportJob((prev) => ({
            ...prev,
            ...data,
          }));
        } else {
          // Update live status, position, ETA, and progress message
          setActiveImportJob((prev) => ({
            ...prev,
            ...data,
          }));
        }
      } catch (err) {
        console.error('Polling import status error:', err);
      }
    }, 1500);

    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [activeImportJob?.job_id, activeImportJob?.status, playSuccessChime]);

  const handleStartImportJob = (jobData) => {
    setActiveImportJob(jobData);
  };

  const handleStartBatchImport = async ({ items, selectedFolderId, autoGenerateIpa = true }) => {
    if (!items || items.length === 0) return;

    if (batchAbortControllerRef.current) {
      batchAbortControllerRef.current.abort();
    }
    const abortController = new AbortController();
    batchAbortControllerRef.current = abortController;

    const total = items.length;
    setActiveBatchJob({
      isBatch: true,
      status: 'processing',
      current: 1,
      total,
      percent: 5,
      activeTitle: items[0].title || 'Đang kết nối Quizlet...',
      completedSets: [],
      failedSets: [],
    });

    toast(`🚀 Bắt đầu tải hàng loạt ${total} bộ từ Quizlet trong nền...`, { type: 'info' });

    const completed = [];
    const failed = [];
    let lastCreatedSetId = '';
    const processedQids = new Set();

    for (let i = 0; i < total; i++) {
      if (abortController.signal.aborted) break;

      const item = items[i];
      const startPercent = Math.max(5, Math.round((i / total) * 100));

      setActiveBatchJob((prev) => ({
        ...prev,
        current: i + 1,
        percent: startPercent,
        activeTitle: item.title || `Bộ từ #${i + 1}`,
      }));

      // Extract Quizlet ID if available
      const qidMatch = item.quizletUrl?.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)/);
      const qid = qidMatch ? qidMatch[1] : null;

      if (qid && processedQids.has(qid)) {
        continue;
      }
      if (qid) {
        processedQids.add(qid);
      }

      // Check if this set already exists in user's library
      const existingSet = setsRef.current.find((s) => {
        if (qid && (s.quizletId === qid || s.id === `set-quizlet-${qid}`)) return true;
        if (qid && s.description && s.description.includes(qid)) return true;
        if (s.quizletUrl && item.quizletUrl && s.quizletUrl === item.quizletUrl) return true;
        return false;
      });

      if (existingSet) {
        // Link existing set to selected folder if provided
        if (selectedFolderId) {
          const currentFolders = foldersRef.current;
          const updatedFolders = assignSetToFolder(currentFolders, selectedFolderId, existingSet.id);
          foldersRef.current = updatedFolders;
          setFolders(updatedFolders);
          saveFolders(updatedFolders);
          setActiveFolderId(selectedFolderId);
        }

        // Sync user Sheet title to existing set if different
        if (item.title && item.title !== existingSet.title) {
          const previousSets = setsRef.current;
          const currentSets = setsRef.current.map((s) => (s.id === existingSet.id ? { ...s, title: item.title } : s));
          setsRef.current = currentSets;
          setSets(currentSets);
          await saveSetsAsync(currentSets, currentUserRef.current?.id ?? 'guest', previousSets);
        }

        lastCreatedSetId = existingSet.id;
        completed.push({
          id: existingSet.id,
          title: existingSet.title,
          count: existingSet.cards?.length || 0,
        });

        toast(`ℹ️ "${existingSet.title}" (${existingSet.cards?.length || 0} thẻ) đã có sẵn trong tài khoản${selectedFolderId ? ' — đã gán vào thư mục' : ''}.`, {
          type: 'info',
          duration: 4000,
        });
        continue;
      }

      try {
        const enq = await enqueueQuizletImport(item.quizletUrl, autoGenerateIpa, selectedFolderId || null, abortController.signal);
        const scraped = await pollQuizletImportUntilDone(enq.job_id, { signal: abortController.signal });
        if (scraped && scraped.terms && scraped.terms.length > 0) {
          let cards = scraped.terms.map((t, cIdx) => {
            const parsed = parseCardTerm(t.term);
            const headword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || t.term);
            const example = t.example || parsed.exampleText || '';
            const initialIpa = t.ipa || parsed.inlineIpa || '';
            return {
              id: `c-${Date.now()}-${i}-${cIdx}`,
              term: headword,
              definition: t.definition,
              ipa: initialIpa,
              example,
              example_vi: t.example_vi || '',
              isStarred: false,
            };
          });

          if (autoGenerateIpa) {
            const missingTerms = cards.filter((c) => !c.ipa).map((c) => c.term);
            if (missingTerms.length > 0) {
              try {
                const phoneticsMap = await fetchBatchPhonetics(missingTerms);
                cards = cards.map((c) => ({
                  ...c,
                  ipa: c.ipa || phoneticsMap[c.term] || '',
                }));
              } catch {
                // Ignore phonetics error
              }
            }
          }

          const finalTitle = item.title || scraped.title || `Học phần ${i + 1}`;
          const newSetId = `set-${Date.now()}-${i}`;
          lastCreatedSetId = newSetId;
          const newSet = {
            id: newSetId,
            title: finalTitle,
            description: item.date
              ? `Ngày: ${item.date} • ${item.tabName || ''} • Quizlet: ${item.quizletUrl}`
              : (item.tabName ? `${item.tabName} • Quizlet: ${item.quizletUrl}` : `Nhập từ Quizlet: ${item.quizletUrl}`),
            quizletUrl: item.quizletUrl,
            quizletId: qid || undefined,
            createdAt: new Date().toISOString(),
            cards,
          };

          // Safely prepend to current sets avoiding stale closure
          const currentSets = setsRef.current;
          const updatedSets = [newSet, ...currentSets.filter((s) => s.id !== newSetId)];
          setsRef.current = updatedSets;
          setSets(updatedSets);
          await saveSetsAsync(updatedSets, currentUserRef.current?.id ?? 'guest', currentSets);

          if (selectedFolderId) {
            const currentFolders = foldersRef.current;
            const updatedFolders = assignSetToFolder(currentFolders, selectedFolderId, newSetId);
            foldersRef.current = updatedFolders;
            setFolders(updatedFolders);
            saveFolders(updatedFolders);
            setActiveFolderId(selectedFolderId);
          }

          // Xóa bỏ syncUserData từng nhịp lặp (tránh O(N^2) delta diff trên mạng di động).
          // Toàn bộ batch sẽ được syncUserData gom 1 lần duy nhất ở cuối batch (dòng 1727).

          completed.push({
            id: newSetId,
            title: finalTitle,
            count: cards.length,
          });

          playSuccessChime();

          toast(`✅ Đã nhập thành công bộ ${i + 1}/${total}: "${finalTitle}" (${cards.length} thẻ)`, {
            type: 'success',
            duration: 4000,
          });
        } else {
          throw new Error('Không trích xuất được từ vựng từ link này');
        }
      } catch (err) {
        if (abortController.signal.aborted) break;
        console.error(`Lỗi khi nhập ${item.title}:`, err);
        const failItem = {
          title: item.title || `Bộ từ #${i + 1}`,
          url: item.quizletUrl || '',
          error: err.message || 'Lỗi kết nối',
        };
        failed.push(failItem);
        toast(`⚠️ Không thể nhập bộ ${i + 1}: "${failItem.title}" (${failItem.error})`, { type: 'error', duration: 5000 });
      }

      const endPercent = Math.round(((i + 1) / total) * 100);
      setActiveBatchJob((prev) => ({
        ...prev,
        current: i + 1,
        percent: endPercent,
        completedSets: [...completed],
        failedSets: [...failed],
      }));

      if (i < total - 1 && !abortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    if (abortController.signal.aborted) {
      if (currentUserRef.current && completed.length > 0) {
        syncUserData(setsRef.current, foldersRef.current, { immediate: true });
      }
      toast('Đã dừng tiến trình nhập hàng loạt.', { type: 'info' });
      setActiveBatchJob(null);
      return;
    }

    if (completed.length > 0) {
      if (lastCreatedSetId) {
        setActiveId(lastCreatedSetId);
        setActiveSetId(lastCreatedSetId);
      }
      if (currentUserRef.current) {
        syncUserData(setsRef.current, foldersRef.current, { immediate: true });
      }
      setActiveBatchJob({
        isBatch: true,
        status: 'completed',
        total,
        current: total,
        percent: 100,
        completedSets: completed,
        failedSets: failed,
        lastSetId: lastCreatedSetId,
      });
      playSuccessChime();

      // Thông báo hệ thống tổng kết duy nhất một lần sau khi hoàn thành toàn bộ batch (tag cố định để tránh chồng chéo)
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(`🎉 Hoàn tất nhập ${completed.length}/${total} bộ từ Quizlet!`, {
          body: failed.length > 0
            ? `Thành công ${completed.length} bộ, thất bại ${failed.length} bộ.`
            : `Toàn bộ ${completed.length} bộ thẻ đã sẵn sàng để học.`,
          tag: 'quizfast-batch-import',
        });
      }

      // Tránh popup greeting chào hỏi đập vào mặt ngay sau khi vừa nạp học phần
      try {
        sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
      } catch {}
      setIsDailyGreetingOpen(false);

      if (failed.length > 0) {
        const failedNames = failed.map((f) => f.title).join(', ');
        toast(`🎉 Đã nhập ${completed.length}/${total} bộ từ. ⚠️ Thất bại ${failed.length} bộ: ${failedNames}`, {
          type: 'warning',
          duration: 9000,
        });
      } else {
        toast(`🎉 Đã hoàn tất nhập ${completed.length}/${total} bộ từ Quizlet!`, {
          type: 'success',
          duration: 5000,
        });
      }
    } else {
      setActiveBatchJob({
        isBatch: true,
        status: 'failed',
        total,
        current: total,
        percent: 100,
        completedSets: [],
        failedSets: failed,
        error: failed.map((f) => `${f.title}: ${f.error}`).join('; '),
      });
      const failedSummary = failed.map((f) => `• ${f.title}: ${f.error}`).join('\n');
      toast(`❌ Không thể nhập bộ từ nào:\n${failedSummary}`, { type: 'error', duration: 8000 });
    }
  };

  const handleCancelBatchImport = () => {
    if (batchAbortControllerRef.current) {
      batchAbortControllerRef.current.abort();
    }
    setActiveBatchJob(null);
  };

  const handleCancelImportJob = async (jobId) => {
    try {
      await cancelQuizletImport(jobId);
    } catch (err) {
      console.error('Cancel job error:', err);
    } finally {
      setActiveImportJob(null);
    }
  };

  const handleDismissImportToast = () => {
    setActiveImportJob(null);
    setActiveBatchJob(null);
  };

  const handleLearnNowImported = (setId) => {
    if (setId) {
      handleSelectSet(setId);
      setActiveStudyMode('learn');
      setActiveMode('learn');
    }
    setShowLibrary(false);
    setActiveImportJob(null);
    setActiveBatchJob(null);
  };


  const handleRestoreSets = (restoredSets) => {
    updateSets(restoredSets);
    if (restoredSets.length > 0) {
      setActiveId(restoredSets[0].id);
      setActiveSetId(restoredSets[0].id);
    }
  };

  const handleRestoreBackup = (backupData) => {
    if (!backupData || typeof backupData !== 'object') return;
    if (backupData.sets && Array.isArray(backupData.sets) && backupData.sets.length > 0) {
      updateSets(backupData.sets);
      setActiveId(backupData.sets[0].id);
      setActiveSetId(backupData.sets[0].id);
    }
    if (backupData.folders && Array.isArray(backupData.folders)) {
      updateFolders(backupData.folders);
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

  // Điều phối thời điểm hiển thị thẻ cài đặt PWA: hiển thị khi vào app, ẩn khi đang chơi mini-game (quiz/match/spelling) hoặc có modal đang mở
  const isGameModeActive = activeMode === 'match' || activeMode === 'quiz' || activeMode === 'spelling';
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
    if (!activeSet || !Array.isArray(activeSet.cards)) return [];
    if (activeSet.id === '__global_due__') return activeSet.cards;
    const plannedIds = new Set(
      dailyPlan.dueCards
        .filter((card) => String(card.originSetId) === String(activeSet.id))
        .map((card) => String(card.id))
    );
    return getDueCards(activeSet.cards, todayStr).filter((card) => plannedIds.has(String(card.id)));
  }, [activeSet, todayStr, dailyPlan]);

  const activeSetSRSStats = useMemo(() => {
    return {
      dueCount: activeSetDueCards.length,
      totalCards: activeSet?.cards?.length || 0,
    };
  }, [activeSetDueCards, activeSet]);

  const handleStartSetDue = useCallback((targetSetId) => {
    if (targetSetId && targetSetId !== activeSetId) {
      setActiveId(targetSetId);
      setActiveSetId(targetSetId);
      // Đồng bộ thư mục chứa bộ đích như handleSelectSet: nếu không, filteredSets
      // vẫn lọc theo thư mục đang mở và activeSet rơi về filteredSets[0], khiến
      // nút "Học" ở màn hình hoàn thành mở nhầm bộ đầu tiên của thư mục cũ khi
      // bộ đích nằm ở thư mục khác (báo cáo tester 01/11/2026).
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
  }, [activeSetId, closeModal, scrollToTop]);

  const handleStartGlobalDue = useCallback(() => {
    const dueCards = getDailyStudyPlan(setsRef.current, todayStr, dailyNewLimit).dueCards;
    if (dueCards.length === 0) {
      toast('Hôm nay không còn từ vựng nào đến hạn cần ôn!', { type: 'info' });
      return;
    }
    globalDueSessionCardsRef.current = dueCards.map((c) => ({
      id: c.id,
      originSetId: c.originSetId,
      originSetTitle: c.originSetTitle,
    }));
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
  }, [todayStr, dailyNewLimit, closeModal, scrollToTop]);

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
        setActiveId(set.id);setActiveSetId(set.id);setShowLibrary(false);
        setActiveMode('learn');setActiveStudyMode('learn');
        sessionStorage.setItem(greetingDismissedKey(currentUser.id),'true');setIsDailyGreetingOpen(false);
        scrollToTop();
      } else toast('Bộ từ không có trong tài khoản đang đăng nhập hoặc đã bị xoá.',{type:'error'});
    }
    const url=new URL(window.location.href);
    for(const key of ['source','study','review','open_set']) url.searchParams.delete(key);
    historyAdapter.replaceUrl(url.pathname+url.search+url.hash, historyAdapter.getState() || window.history.state);
  },[extensionLaunch,currentUser,libraryReadyUserId,setIsDailyGreetingOpen,scrollToTop,openModal]);

  const startupGreetingEvaluatedRef = useRef(false);
  const startupGreetingOwnerRef = useRef(currentUser?.id ?? null);
  if (startupGreetingOwnerRef.current !== (currentUser?.id ?? null)) {
    startupGreetingOwnerRef.current = currentUser?.id ?? null;
    startupGreetingEvaluatedRef.current = false;
  }

  useEffect(() => {
    if (!currentUser || !isHydrated || startupGreetingEvaluatedRef.current) return;
    startupGreetingEvaluatedRef.current = true;

    if (extensionLaunch) return;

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
  }, [currentUser, isHydrated, extensionLaunch, dueSets.length, isVoiceOnboardOpen, isPushOnboardOpen, openModal]);

  const handleCloseDailyGreeting = useCallback(() => {
    try {
      sessionStorage.setItem(greetingDismissedKey(currentUser?.id), 'true');
    } catch {}
    setIsDailyGreetingOpen(false);
    closeModal(MODAL_IDS.DAILY_DUE_GREETING);

    try {
      if (!localStorage.getItem('quizfast_user_voice_selected')) {
        openModal(MODAL_IDS.VOICE_ONBOARDING);
      }
    } catch {}
  }, [closeModal, openModal, currentUser?.id]);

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
    },
    [MODAL_IDS.DAILY_DUE_GREETING]: {
      dueSets,
      topDueSet,
      totalDueCount: totalDueCards,
      dailyNewLimit,
      introducedToday: dailyPlan.introducedToday,
      streakData,
      totalSetsCount: sets.length,
      onStartSetDue: handleStartSetDue,
      onStartGlobalDue: handleStartGlobalDue,
      onClose: handleCloseDailyGreeting,
    },
    [MODAL_IDS.HELP]: {
      onSelectMode: (mode) => {
        handleSelectMode(mode);
        handleCloseHelp();
      },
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
      cards: activeSet?.cards || [],
      title: activeSet?.title ? `Rảnh tay: ${activeSet.title}` : 'Luyện nghe Rảnh tay',
    },
    [MODAL_IDS.ANALYTICS]: {
      sets,
      streakData,
      user: currentUser,
    },
  }), [
    handleImportSet, handleCreateFolder, setIsSettingsOpen, folders, sets, activeFolderId,
    activeBatchJob, activeImportJob, handleStartImportJob, handleStartBatchImport, handleCancelImportJob,
    activeSet, currentUser, handleRestoreBackup, handleRestoreSets, handleSaveSettings,
    dueSets, topDueSet, totalDueCards, dailyNewLimit, dailyPlan.introducedToday, streakData, handleStartSetDue, handleStartGlobalDue,
    handleCloseDailyGreeting, closeModal, openModal,
    handleSelectMode, handlePushOnboardDone, simulatedDate, handleSetSimulatedDate, loadTodaySchedules, feedbackContext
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
        onOpenFeedback={() => handleOpenFeedback(null)}
        onOpenAnalytics={() => setIsAnalyticsOpen(true)}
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
            {/* Simulated Date Warning Banner */}
            {simulatedDate && (
          <div className="simulated-date-banner">
            <Clock size={15} color="#f59e0b" />
            <span>
              Đang thử nghiệm giả lập ngày: <strong>{simulatedDate}</strong>. Lịch học của ngày này đang được áp dụng.
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleSetSimulatedDate('')}
              style={{ marginLeft: 'auto', fontSize: 11, padding: '2px 8px', color: '#f59e0b', borderColor: '#f59e0b' }}
            >
              ✕ Trở về thực tế
            </button>
          </div>
        )}

            {/* Pending Approval Banner (For newly registered or pending users) */}
            {!currentUser && pendingUser && !isPendingBannerDismissed && (
              <div className="pending-approval-banner">
                <div className="pending-banner-inner">
                  <div className="pending-banner-icon-box">
                    <Sparkles size={22} className="pending-sparkle-icon" />
                  </div>
                  <div className="pending-banner-text-box">
                    <div className="pending-banner-title">
                      <span>🎉 Chào mừng <strong>{pendingUser.full_name || pendingUser.username}</strong>! Tài khoản đang chờ Quản trị viên kích hoạt</span>
                      <span className="pending-status-pill">Chờ duyệt</span>
                    </div>
                    <p className="pending-banner-desc">
                      Để bảo vệ chất lượng dữ liệu, quyền tạo bộ từ &amp; AI sẽ tự động mở khóa sau khi Admin duyệt. Trong lúc chờ, bạn có thể <strong>học và luyện tập tự do toàn bộ các bộ từ mẫu bên dưới</strong> với âm thanh chuẩn native!
                    </p>
                  </div>
                  <div className="pending-banner-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => handleCheckPendingApproval(false)}
                      disabled={isCheckingApproval}
                      title="Kiểm tra xem giáo viên đã duyệt tài khoản của bạn chưa"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <RefreshCw size={14} className={isCheckingApproval ? 'spin-icon' : ''} />
                      <span>{isCheckingApproval ? 'Đang kiểm tra...' : '🔄 Kiểm tra trạng thái duyệt'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary pending-action-explore-btn"
                      onClick={() => {
                        const el = document.querySelector('.flashcard-section') || document.querySelector('.mode-navigation');
                        if (el) el.scrollIntoView({ behavior: 'smooth' });
                      }}
                    >
                      Học thử ngay →
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost pending-dismiss-btn"
                      onClick={handleDismissPendingBanner}
                      title="Đóng thông báo"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Guest Experience Banner (For visitors who haven't registered) */}
            {!currentUser && !pendingUser && !isGuestBannerDismissed && !['learn', 'due', 'match', 'spelling', 'quiz'].includes(activeMode) && (
              <div className="guest-welcome-banner">
                <div className="guest-banner-inner">
                  <div className="guest-banner-icon-box">
                    <Rocket size={20} className="guest-rocket-icon" />
                  </div>
                  <div className="guest-banner-text-box">
                    <div className="guest-banner-title">
                      <span>Chế độ Trải nghiệm Khách</span>
                      <span className="guest-free-pill">Miễn phí 100%</span>
                    </div>
                    <p className="guest-banner-desc">
                      Bạn đang trải nghiệm các bộ từ vựng mẫu với âm thanh chuẩn native và mini-game.
                    </p>
                  </div>
                  <div className="guest-banner-actions">
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost guest-dismiss-btn"
                      onClick={handleDismissGuestBanner}
                      title="Đóng thông báo"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              </div>
            )}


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
                      width: 38,
                      height: 38,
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
                    title={activeSet?.title}
                  >
                    {activeSet?.title}
                  </h1>
                </div>
                {currentUser && (
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost study-mobile-logout"
                    onClick={() => handleLogout()}
                    title="Đăng xuất"
                    aria-label="Đăng xuất"
                  >
                    <LogOut size={18} />
                  </button>
                )}
              </div>
            )}

            {/* Mode Navigation Tabs (Học & Ôn tập / Ghép thẻ / Chính tả) */}
            {showLibrary ? (
              <LibraryHome
                folders={folders}
                sets={sets}
                activeSetId={activeSet?.id}
                activeFolderId={activeFolderId}
                onOpenSet={(id, mode) => {
                  const targetFolder = folders.find((f) => (f.setIds || []).includes(id));
                  if (targetFolder) setActiveFolderId(targetFolder.id);
                  if (mode) {
                    setActiveMode(mode);
                    setActiveStudyMode(mode);
                  }
                  handleSelectSet(id, Boolean(mode));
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
            <>
            {activeSet?.isScheduledToday && (
              <div className="raised-scheduled-banner">
                <div className="raised-tag-row">
                  <span className="raised-glow-pill">📢 BÀI HỌC THEO LỊCH</span>
                  <span className="raised-class-pill">
                    {activeSet.scheduleClass === 'all' ? 'Toàn trung tâm' : (activeSet.scheduleClass || 'Lớp học')}
                  </span>
                </div>
                <div className="raised-banner-desc">
                  {activeSet.scheduleNote
                    ? `📝 "${activeSet.scheduleNote}"`
                    : 'Giáo viên đã lên lịch học cho bộ từ này hôm nay. Hãy hoàn thành các từ vựng bên dưới nhé!'}
                </div>
              </div>
            )}
            <ModeNavigation
              activeMode={activeMode}
              onSelectMode={handleSelectMode}
              srsStats={activeSetSRSStats}
            />

            {/* Conditional Study Mode Views (Isolated inside StudyModeErrorBoundary so Header & Logout remain alive) */}
            <StudyModeErrorBoundary
              activeMode={activeMode}
              activeSetId={activeSet?.id}
              boundaryKey={studyBoundaryKey}
              onSafeRecovery={handleSafeRecoveryFromBoundary}
            >
            {activeMode === 'match' ? (
              <MatchMode
                set={activeSet}
                sets={sets}
                recentLearnedCards={recentLearnedCards}
                onSelectSet={(id) => handleSelectSet(id, true)}
                onBackToLearn={() => handleSelectMode('due')}
              />
            ) : activeMode === 'spelling' ? (
              <SpellingMode
                set={activeSet}
                sets={sets}
                recentLearnedCards={recentLearnedCards}
                onSelectSet={(id) => handleSelectSet(id, true)}
                onBackToLearn={() => handleSelectMode('due')}
              />
            ) : activeMode === 'quiz' ? (
              <QuizMode
                set={activeSet}
                sets={sets}
                recentLearnedCards={recentLearnedCards}
                onSelectSet={(id) => handleSelectSet(id, true)}
                onBackToLearn={() => handleSelectMode('due')}
              />
            ) : (
              <LearnMode
                key={`${dailyOwner}-${activeSet?.id || 'set'}-${activeMode}`}
                set={activeSet}
                sets={sets}
                todayStr={todayStr}
                dailyNewLimit={dailyNewLimit}
                userId={currentUser?.id ?? 'guest'}
                initialScope={activeMode === 'due' ? 'due' : 'all'}
                onSelectSet={handleSelectSet}
                onStartSetDue={handleStartSetDue}
                onUpdateSets={handleUpdateSetsFromLearn}
                onUpdateSet={handleUpdateSet}
                onToggleStar={handleToggleStar}
                autoPlayDefault={appSettings.autoPlayAudio}
                onCardChange={handleCardChange}
                cardFrontSide={appSettings.cardFrontSide || 'term'}
                examplePlacement={appSettings.examplePlacement || 'back_only'}
                onUpdateCardIpa={handleUpdateCardIpa}
                onDeleteCard={handleDeleteCard}
                onAddCard={handleAddCard}
                onUpdateCard={handleUpdateCard}
                onOpenSettings={handleOpenSettings}
                onOpenFeedback={handleOpenFeedback}
                onOpenHandsFree={handleOpenHandsFree}
                recentLearnedCards={recentLearnedCards}
                onSaveRecentLearned={handleSaveRecentLearned}
              />
            )}
            </StudyModeErrorBoundary>
            </>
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
