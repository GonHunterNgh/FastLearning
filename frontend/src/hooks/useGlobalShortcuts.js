import { useEffect } from 'react';

export function useGlobalShortcuts({
  hasOpenModal,
  activeSet,
  showLibrary,
  activeMode,
  handleOpenImport,
  handleOpenCreateSet,
}) {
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
}
