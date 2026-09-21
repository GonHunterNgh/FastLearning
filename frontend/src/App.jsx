import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Header from './components/Header';
import LearnMode from './components/LearnMode';
import ModeNavigation from './components/ModeNavigation';
import MatchMode from './components/MatchMode';
import SpellingMode from './components/SpellingMode';
import MobileBottomNav from './components/MobileBottomNav';
import ImportModal from './components/ImportModal';
import CreateSetModal from './components/CreateSetModal';
import SettingsModal from './components/SettingsModal';
import FolderModal from './components/FolderModal';
import AuthModal from './components/AuthModal';
import AdminModal from './components/AdminModal';
import {
  getSets,
  saveSets,
  DEFAULT_GUEST_SETS,
  getActiveSetId,
  setActiveSetId,
  getActiveStudyMode,
  setActiveStudyMode,
  getAppSettings,
  saveAppSettings,
  getFolders,
  saveFolders,
} from './services/storage';
import {
  getCurrentUser,
  clearAuthSession,
  syncUserData,
  fetchUserData,
  fetchAllUsers,
} from './services/auth';
import { audioPrefetchManager } from './services/audioPrefetchManager';
import { getSRSStats, getTodayDateString } from './services/srsEngine';
import { assignSetToFolder } from './services/exportFolderEngine';

export default function App() {
  const [sets, setSets] = useState(() => getSets());
  const [activeSetId, setActiveId] = useState(() => getActiveSetId());
  const [activeMode, setActiveMode] = useState(() => getActiveStudyMode());
  const [appSettings, setAppSettings] = useState(() => getAppSettings());
  const [folders, setFolders] = useState(() => getFolders());
  const [activeFolderId, setActiveFolderId] = useState(null);
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false);
  const [isCreateSetOpen, setIsCreateSetOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [authInitialMode, setAuthInitialMode] = useState('login');
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(() => getCurrentUser());
  const [pendingUsersCount, setPendingUsersCount] = useState(0);
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('fastlearning_theme') || 'dark';
  });

  // Sync theme to document element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('fastlearning_theme', theme);
  }, [theme]);

  // Load user data and pending users count on mount or when user changes
  useEffect(() => {
    if (!currentUser) return;

    // 1. Fetch user data from database
    fetchUserData().then((cloudData) => {
      if (cloudData && Array.isArray(cloudData.sets) && cloudData.sets.length > 0) {
        setSets(cloudData.sets);
        saveSets(cloudData.sets);
        if (Array.isArray(cloudData.folders)) {
          setFolders(cloudData.folders);
          saveFolders(cloudData.folders);
        }
      } else {
        // First time cloud sync for this user: upload local sets to server
        syncUserData(sets, folders);
      }
    });

    // 2. If Admin, check pending users count
    if (currentUser.role === 'admin') {
      fetchAllUsers()
        .then((users) => {
          const pending = users.filter((u) => !u.is_approved).length;
          setPendingUsersCount(pending);
        })
        .catch(() => {});
    }
  }, [currentUser?.id]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Save folders when changed & sync to server
  const updateFolders = (newFolders) => {
    setFolders(newFolders);
    saveFolders(newFolders);
    if (currentUser) {
      syncUserData(sets, newFolders);
    }
  };

  // Save sets when changed & sync to server
  const updateSets = (newSets) => {
    setSets(newSets);
    saveSets(newSets);
    if (currentUser) {
      syncUserData(newSets, folders);
    }
  };

  const handleLoginSuccess = (user) => {
    setCurrentUser(user);
    setAuthNotice('');
  };

  const handleLogout = () => {
    clearAuthSession();
    setCurrentUser(null);
    setPendingUsersCount(0);
    // Reset guest view to 6 trial demo words
    setSets(DEFAULT_GUEST_SETS);
    setActiveId(DEFAULT_GUEST_SETS[0].id);
    setActiveSetId(DEFAULT_GUEST_SETS[0].id);
    saveSets(DEFAULT_GUEST_SETS);
  };

  // Require login/register for member-only actions
  const requireAuth = (actionName, targetMode = 'register') => {
    setAuthNotice(`Vui lòng đăng nhập hoặc tạo tài khoản để ${actionName}.`);
    setAuthInitialMode(targetMode);
    setIsAuthOpen(true);
  };

  const handleOpenCreateSet = () => {
    if (!currentUser) {
      requireAuth('tự tạo và lưu trữ học phần riêng của bạn', 'register');
      return;
    }
    setIsCreateSetOpen(true);
  };

  const handleOpenImport = () => {
    if (!currentUser) {
      requireAuth('nhập học phần từ Quizlet và Google Sheets', 'register');
      return;
    }
    setIsImportOpen(true);
  };

  const handleOpenFolders = () => {
    if (!currentUser) {
      requireAuth('quản lý thư mục học tập', 'login');
      return;
    }
    setIsFolderModalOpen(true);
  };


  // Filter sets by active folder (if one is selected)
  const filteredSets = useMemo(() => {
    if (!activeFolderId) return sets;
    const folder = folders.find((f) => f.id === activeFolderId);
    if (!folder || !Array.isArray(folder.setIds)) return sets;
    const matched = sets.filter((s) => folder.setIds.includes(s.id));
    return matched.length > 0 ? matched : sets;
  }, [sets, folders, activeFolderId]);

  // Active study set
  const activeSet = filteredSets.find((s) => s.id === activeSetId) || filteredSets[0] || sets[0];


  // Switch study mode and persist to localStorage
  const handleSelectMode = (mode) => {
    setActiveMode(mode);
    setActiveStudyMode(mode);
  };

  // Switch set
  const handleSelectSet = (id) => {
    setActiveId(id);
    setActiveSetId(id);
  };

  const [currentCardIndex, setCurrentCardIndex] = useState(0);

  // Track active card position across modes and notify prefetch manager
  const handleCardChange = useCallback((index) => {
    setCurrentCardIndex(index);
    audioPrefetchManager.onCardChange(index);
  }, []);

  // When user saves settings, update state and notify prefetch manager if voice changed
  const handleSaveSettings = (newSettings) => {
    setAppSettings(newSettings);
    if (newSettings?.speechVoice) {
      audioPrefetchManager.onVoiceChange(newSettings.speechVoice, currentCardIndex);
    }
  };

  // Smart audio prefetch: initialize 10-word sliding window for the active set
  useEffect(() => {
    if (!activeSet || !Array.isArray(activeSet.cards) || activeSet.cards.length === 0) return;
    setCurrentCardIndex(0);
    audioPrefetchManager.setCards(activeSet.cards);
  }, [activeSet?.id]);

  // Update a single card's IPA on-demand
  const handleUpdateCardIpa = (cardId, ipa) => {
    if (!activeSet) return;
    const updatedCards = activeSet.cards.map((c) =>
      c.id === cardId ? { ...c, ipa } : c
    );
    const updatedSets = sets.map((s) =>
      s.id === activeSet.id ? { ...s, cards: updatedCards } : s
    );
    updateSets(updatedSets);
  };

  // Global shortcut: Key 'I' opens Import Modal, Key 'N' opens Create Set Modal
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable
      ) {
        return;
      }
      if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        handleOpenImport();
      }
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleOpenCreateSet();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleToggleStar = (cardId) => {
    if (!activeSet) return;
    const updatedCards = activeSet.cards.map((c) =>
      c.id === cardId ? { ...c, isStarred: !c.isStarred } : c
    );
    const updatedSets = sets.map((s) =>
      s.id === activeSet.id ? { ...s, cards: updatedCards } : s
    );
    updateSets(updatedSets);
  };

  const handleDeleteCard = (cardId) => {
    if (!activeSet) return;
    const updatedCards = activeSet.cards.filter((c) => c.id !== cardId);
    const updatedSets = sets.map((s) =>
      s.id === activeSet.id ? { ...s, cards: updatedCards } : s
    );
    updateSets(updatedSets);
  };

  const handleAddCard = (newCard) => {
    if (!activeSet) return;
    const updatedCards = [...activeSet.cards, newCard];
    const updatedSets = sets.map((s) =>
      s.id === activeSet.id ? { ...s, cards: updatedCards } : s
    );
    updateSets(updatedSets);
  };

  const handleImportSet = (newSetOrSets, targetFolderId = null) => {
    const toAdd = Array.isArray(newSetOrSets) ? newSetOrSets : [newSetOrSets];
    if (toAdd.length === 0) return;
    const updatedSets = [...toAdd, ...sets];
    updateSets(updatedSets);
    setActiveId(toAdd[0].id);
    setActiveSetId(toAdd[0].id);

    if (targetFolderId) {
      let updatedFolders = folders;
      toAdd.forEach((s) => {
        updatedFolders = assignSetToFolder(updatedFolders, targetFolderId, s.id);
      });
      updateFolders(updatedFolders);
      setActiveFolderId(targetFolderId);
    }
  };


  const handleRestoreSets = (restoredSets) => {
    updateSets(restoredSets);
    if (restoredSets.length > 0) {
      setActiveId(restoredSets[0].id);
      setActiveSetId(restoredSets[0].id);
    }
  };

  const handleRestoreBackup = (backupData) => {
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

  const todayStr = useMemo(() => getTodayDateString(), []);
  const currentSetSRSStats = useMemo(() => {
    if (!activeSet || !Array.isArray(activeSet.cards)) return { totalCards: 0, dueCount: 0 };
    return getSRSStats(activeSet.cards, todayStr);
  }, [activeSet, todayStr]);

  return (
    <div className="app-layout">
      <Header
        sets={filteredSets}
        activeSetId={activeSet?.id}
        onSelectSet={handleSelectSet}
        onOpenCreateSet={handleOpenCreateSet}
        onOpenImport={handleOpenImport}
        onOpenSettings={() => setIsSettingsOpen(true)}
        folders={folders}
        activeFolderId={activeFolderId}
        onOpenFolders={handleOpenFolders}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        user={currentUser}
        pendingUsersCount={pendingUsersCount}
        onOpenAuth={() => {
          setAuthNotice('');
          setAuthInitialMode('login');
          setIsAuthOpen(true);
        }}
        onOpenAdmin={() => setIsAdminOpen(true)}
        onLogout={handleLogout}
      />

      <main className="main-content">
        {/* Set Overview Title */}
        <div style={{ marginBottom: 12 }}>
          <h1
            style={{
              fontSize: 26,
              fontWeight: 800,
              color: 'var(--text-primary)',
              letterSpacing: '-0.5px',
              margin: 0,
            }}
          >
            {activeSet?.title}
          </h1>
        </div>

        {/* Mode Navigation Tabs (Học & Ôn tập / Ghép thẻ / Chính tả) */}
        <ModeNavigation
          activeMode={activeMode}
          onSelectMode={handleSelectMode}
          srsStats={currentSetSRSStats}
        />

        {/* Conditional Study Mode Views */}
        {activeMode === 'match' ? (
          <MatchMode
            set={activeSet}
            onBackToLearn={() => handleSelectMode('learn')}
          />
        ) : activeMode === 'spelling' ? (
          <SpellingMode
            set={activeSet}
            onBackToLearn={() => handleSelectMode('learn')}
          />
        ) : (
          <LearnMode
            set={activeSet}
            sets={sets}
            onUpdateSets={updateSets}
            onToggleStar={handleToggleStar}
            autoPlayDefault={appSettings.autoPlayAudio}
            onCardChange={handleCardChange}
            cardFrontSide={appSettings.cardFrontSide || 'term'}
            onUpdateCardIpa={handleUpdateCardIpa}
            onDeleteCard={handleDeleteCard}
            onAddCard={handleAddCard}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}
      </main>

      {/* Modals */}
      <CreateSetModal
        isOpen={isCreateSetOpen}
        onClose={() => setIsCreateSetOpen(false)}
        onSaveSet={handleImportSet}
        onOpenSettings={() => setIsSettingsOpen(true)}
        folders={folders}
        activeFolderId={activeFolderId}
      />

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportSet={handleImportSet}
        onOpenSettings={() => setIsSettingsOpen(true)}
        folders={folders}
        activeFolderId={activeFolderId}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        sets={sets}
        activeSetId={activeSet?.id}
        folders={folders}
        onRestoreBackup={handleRestoreBackup}
        onRestoreSets={handleRestoreSets}
        onSaveSettings={handleSaveSettings}
      />

      <FolderModal
        isOpen={isFolderModalOpen}
        onClose={() => setIsFolderModalOpen(false)}
        folders={folders}
        sets={sets}
        activeFolderId={activeFolderId}
        onSelectFolder={setActiveFolderId}
        onUpdateFolders={updateFolders}
      />

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => {
          setIsAuthOpen(false);
          setAuthNotice('');
        }}
        initialMode={authInitialMode}
        notice={authNotice}
        onLoginSuccess={handleLoginSuccess}
      />

      <AdminModal
        isOpen={isAdminOpen}
        onClose={() => setIsAdminOpen(false)}
        onUsersUpdated={(pendingCount) => setPendingUsersCount(pendingCount)}
      />

      {/* Mobile Bottom Navigation Bar (Visible only on screens <= 768px via CSS) */}
      <MobileBottomNav
        activeMode={activeMode}
        onSelectMode={handleSelectMode}
        srsStats={currentSetSRSStats}
      />
    </div>
  );
}


