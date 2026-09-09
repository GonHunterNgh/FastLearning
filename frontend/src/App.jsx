import React, { useState } from 'react';
import Header from './components/Header';
import FlashcardViewer from './components/FlashcardViewer';
import TermsList from './components/TermsList';
import ImportModal from './components/ImportModal';
import SettingsModal from './components/SettingsModal';
import {
  getSets,
  saveSets,
  getActiveSetId,
  setActiveSetId,
  getAppSettings,
} from './services/storage';

export default function App() {
  const [sets, setSets] = useState(() => getSets());
  const [activeSetId, setActiveId] = useState(() => getActiveSetId());
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Active study set
  const activeSet = sets.find((s) => s.id === activeSetId) || sets[0];

  // Save sets when changed
  const updateSets = (newSets) => {
    setSets(newSets);
    saveSets(newSets);
  };

  const handleSelectSet = (id) => {
    setActiveId(id);
    setActiveSetId(id);
  };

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
        <div style={{ marginBottom: 24 }}>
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

        {/* 3D Interactive Flashcard Viewer */}
        <FlashcardViewer
          cards={activeSet?.cards || []}
          onToggleStar={handleToggleStar}
          autoPlayDefault={getAppSettings().autoPlayAudio}
        />

        {/* Terms List below Flashcard */}
        <TermsList
          cards={activeSet?.cards || []}
          onToggleStar={handleToggleStar}
          onDeleteCard={handleDeleteCard}
          onAddCard={handleAddCard}
        />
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
