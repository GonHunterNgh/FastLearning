import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import FlashcardViewer from './components/FlashcardViewer';
import TermsList from './components/TermsList';
import ModeNavigation from './components/ModeNavigation';
import LearnMode from './components/LearnMode';
import TestMode from './components/TestMode';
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
} from './services/storage';
import { prefetchAudioBatch } from './services/api';


export default function App() {
  const [sets, setSets] = useState(() => getSets());
  const [activeSetId, setActiveId] = useState(() => getActiveSetId());
  const [activeMode, setActiveMode] = useState(() => getActiveStudyMode());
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

  // Background audio prefetch for all words in the active set
  useEffect(() => {
    if (!activeSet || !Array.isArray(activeSet.cards) || activeSet.cards.length === 0) return;

    const rawWords = activeSet.cards.map((c) => c.term).filter(Boolean);
    if (rawWords.length > 0) {
      prefetchAudioBatch(rawWords);
    }
  }, [activeSet?.id]);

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
  const appSettings = getAppSettings();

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

        {/* Mode Navigation Tabs (Learn / Test / Flashcards) */}
        <ModeNavigation
          activeMode={activeMode}
          onSelectMode={handleSelectMode}
          testProgress={currentSetProgress}
        />

        {/* Conditional Study Mode Views */}
        {activeMode === 'learn' && (
          <LearnMode
            cards={activeSet?.cards || []}
            onToggleStar={handleToggleStar}
            onSwitchToTest={() => handleSelectMode('test')}
            autoPlayDefault={appSettings.autoPlayAudio}
          />
        )}

        {activeMode === 'test' && (
          <TestMode
            set={activeSet}
            sets={sets}
            onUpdateSets={updateSets}
            onBackToLearn={() => handleSelectMode('learn')}
            onBackToFlashcards={() => handleSelectMode('flashcards')}
            autoPlayDefault={appSettings.autoPlayAudio}
          />
        )}

        {activeMode === 'flashcards' && (
          <>
            {/* 3D Interactive Flashcard Viewer */}
            <FlashcardViewer
              cards={activeSet?.cards || []}
              onToggleStar={handleToggleStar}
              autoPlayDefault={appSettings.autoPlayAudio}
            />

            {/* Terms List below Flashcard */}
            <TermsList
              cards={activeSet?.cards || []}
              onToggleStar={handleToggleStar}
              onDeleteCard={handleDeleteCard}
              onAddCard={handleAddCard}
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
      />
    </div>
  );
}

