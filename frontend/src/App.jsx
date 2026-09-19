import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Header from './components/Header';
import FlashcardViewer from './components/FlashcardViewer';
import TermsList from './components/TermsList';
import ModeNavigation from './components/ModeNavigation';
import TestMode from './components/TestMode';
import SRSMode from './components/SRSMode';
import MatchMode from './components/MatchMode';
import SpellingMode from './components/SpellingMode';
import ImportModal from './components/ImportModal';
import SettingsModal from './components/SettingsModal';
import {
  getSets,
  saveSets,
  getActiveSetId,
  setActiveSetId,
  getActiveStudyMode,
  setActiveStudyMode,
  getSetTestProgress,
  resetSetTestStatus,
  getAppSettings,
  saveAppSettings,
} from './services/storage';
import { audioPrefetchManager } from './services/audioPrefetchManager';
import { getSRSStats, getTodayDateString } from './services/srsEngine';

export default function App() {
  const [sets, setSets] = useState(() => getSets());
  const [activeSetId, setActiveId] = useState(() => getActiveSetId());
  const [activeMode, setActiveMode] = useState(() => getActiveStudyMode());
  const [appSettings, setAppSettings] = useState(() => getAppSettings());
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Active study set
  const activeSet = sets.find((s) => s.id === activeSetId) || sets[0];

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

  // Switch set with TH3 auto-refresh handling
  const handleSelectSet = (id) => {
    setActiveId(id);
    setActiveSetId(id);

    // TH3: If switching from another set to this set and it was already 100% completed, auto-refresh to untested
    const targetSet = sets.find((s) => s.id === id);
    if (targetSet) {
      const progress = getSetTestProgress(targetSet);
      if (progress.state === 'completed') {
        const refreshedSets = resetSetTestStatus(sets, id);
        updateSets(refreshedSets);
      }
    }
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

  const currentSetProgress = getSetTestProgress(activeSet);
  const todayStr = useMemo(() => getTodayDateString(), []);
  const currentSetSRSStats = useMemo(() => {
    if (!activeSet || !Array.isArray(activeSet.cards)) return { totalCards: 0, dueCount: 0 };
    return getSRSStats(activeSet.cards, todayStr);
  }, [activeSet, todayStr]);

  return (
    <div className="app-layout">
      <Header
        sets={sets}
        activeSetId={activeSet?.id}
        onSelectSet={handleSelectSet}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      <main className="main-content">
        {/* Set Overview Title & Description */}
        <div style={{ marginBottom: 18 }}>
          <h1
            style={{
              fontSize: 28,
              fontWeight: 800,
              color: '#ffffff',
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

        {/* Mode Navigation Tabs (Học / Kiểm tra / Ôn tập SRS) */}
        <ModeNavigation
          activeMode={activeMode}
          onSelectMode={handleSelectMode}
          testProgress={currentSetProgress}
          srsStats={currentSetSRSStats}
        />

        {/* Conditional Study Mode Views */}
        {activeMode === 'test' ? (
          <TestMode
            set={activeSet}
            sets={sets}
            onUpdateSets={updateSets}
            onBackToLearn={() => handleSelectMode('learn')}
            onBackToFlashcards={() => handleSelectMode('learn')}
            autoPlayDefault={appSettings.autoPlayAudio}
            onCardChange={handleCardChange}
            cardFrontSide={appSettings.cardFrontSide || 'term'}
            onUpdateCardIpa={handleUpdateCardIpa}
          />
        ) : activeMode === 'srs' ? (
          <SRSMode
            set={activeSet}
            sets={sets}
            onUpdateSets={updateSets}
            onBackToLearn={() => handleSelectMode('learn')}
            autoPlayDefault={appSettings.autoPlayAudio}
            cardFrontSide={appSettings.cardFrontSide || 'term'}
            onUpdateCardIpa={handleUpdateCardIpa}
          />
        ) : activeMode === 'match' ? (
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
          <>
            {/* 3D Interactive Flashcard Viewer (Học bằng Thẻ ghi nhớ) */}
            <FlashcardViewer
              cards={activeSet?.cards || []}
              setId={activeSet?.id}
              onToggleStar={handleToggleStar}
              autoPlayDefault={appSettings.autoPlayAudio}
              onCardChange={handleCardChange}
              cardFrontSide={appSettings.cardFrontSide || 'term'}
              onUpdateCardIpa={handleUpdateCardIpa}
            />

            {/* Terms List below Flashcard */}
            <TermsList
              cards={activeSet?.cards || []}
              onToggleStar={handleToggleStar}
              onDeleteCard={handleDeleteCard}
              onAddCard={handleAddCard}
              onUpdateCardIpa={handleUpdateCardIpa}
            />
          </>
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
        onRestoreSets={handleRestoreSets}
        onSaveSettings={handleSaveSettings}
      />
    </div>
  );
}

