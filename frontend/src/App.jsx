import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Header from './components/Header';
import LearnMode from './components/LearnMode';
import ModeNavigation from './components/ModeNavigation';
import MatchMode from './components/MatchMode';
import SpellingMode from './components/SpellingMode';
import ImportModal from './components/ImportModal';
import SettingsModal from './components/SettingsModal';
import FolderModal from './components/FolderModal';
import {
  getSets,
  saveSets,
  getActiveSetId,
  setActiveSetId,
  getActiveStudyMode,
  setActiveStudyMode,
  getAppSettings,
  saveAppSettings,
  getFolders,
  saveFolders,
} from './services/storage';
import { audioPrefetchManager } from './services/audioPrefetchManager';
import { getSRSStats, getTodayDateString } from './services/srsEngine';

export default function App() {
  const [sets, setSets] = useState(() => getSets());
  const [activeSetId, setActiveId] = useState(() => getActiveSetId());
  const [activeMode, setActiveMode] = useState(() => getActiveStudyMode());
  const [appSettings, setAppSettings] = useState(() => getAppSettings());
  const [folders, setFolders] = useState(() => getFolders());
  const [activeFolderId, setActiveFolderId] = useState(null);
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('fastlearning_theme') || 'dark';
  });

  // Sync theme to document element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('fastlearning_theme', theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Save folders when changed
  const updateFolders = (newFolders) => {
    setFolders(newFolders);
    saveFolders(newFolders);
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

  // Save sets when changed
  const updateSets = (newSets) => {
    setSets(newSets);
    saveSets(newSets);
  };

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

  // Global shortcut: Key 'I' opens Import Modal (Thêm học phần)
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
        setIsImportOpen(true);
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

  const handleImportSet = (newSet) => {
    const updatedSets = [newSet, ...sets];
    updateSets(updatedSets);
    setActiveId(newSet.id);
    setActiveSetId(newSet.id);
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
        onOpenImport={() => setIsImportOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        folders={folders}
        activeFolderId={activeFolderId}
        onOpenFolders={() => setIsFolderModalOpen(true)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <main className="main-content">
        {/* Set Overview Title & Description */}
        <div style={{ marginBottom: 18 }}>
          <h1
            style={{
              fontSize: 28,
              fontWeight: 800,
              color: 'var(--text-primary)',
              letterSpacing: '-0.5px',
              marginBottom: 6,
            }}
          >
            {activeSet?.title}
          </h1>
          {activeSet?.description && (
            <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
              {activeSet.description}
            </p>
          )}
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
          />
        )}
      </main>

      {/* Modals */}
      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportSet={handleImportSet}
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
    </div>
  );
}

