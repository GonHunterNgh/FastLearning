import { useEffect } from 'react';

export function useGlobalShortcuts({
  hasOpenModal,
  activeSet,
  showLibrary,
  activeMode,
  handleOpenImport,
  handleOpenCreateSet,
  handleOpenCommandPalette,
}) {
  // Global shortcuts:
  // - Cmd/Ctrl+K or '/' opens Global Command Palette
  // - Alt+I opens Import Modal, Alt+N opens Create Set Modal
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;

      const isModalVisible =
        Boolean(typeof hasOpenModal === 'function' && hasOpenModal()) ||
        Boolean(
          typeof document !== 'undefined' &&
          document.querySelector?.('.daily-due-greeting-modal, .modal-backdrop, .modal-dialog, [role="dialog"], .raised-dialog')
        );

      // 0. Cmd/Ctrl+K opens Command Palette from anywhere when no modal is open
      const isCmdK =
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        (e.code === 'KeyK' || (typeof e.key === 'string' && e.key.toLowerCase() === 'k'));
      if (isCmdK) {
        if (isModalVisible || typeof handleOpenCommandPalette !== 'function') return;
        e.preventDefault();
        handleOpenCommandPalette();
        return;
      }

      // 1. Do not trigger other shortcuts if typing in any form input or contentEditable
      const target = e.target;
      if (
        target &&
        (
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          target.isContentEditable ||
          target.closest?.('input, textarea, select, [contenteditable="true"]')
        )
      ) {
        return;
      }

      // 2. Do not trigger if any modal or overlay dialog is open (in state or DOM)
      if (isModalVisible) {
        return;
      }

      // 3. Do not trigger if in active mini-game study mode (where keys might be used for game interaction)
      if (activeSet && !showLibrary && (activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz')) {
        return;
      }

      // 4. '/' opens Command Palette when not typing in an input or mini-game
      if (
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === '/' || (e.code === 'Slash' && !e.shiftKey))
      ) {
        if (typeof handleOpenCommandPalette === 'function') {
          e.preventDefault();
          handleOpenCommandPalette();
          return;
        }
      }

      // 5. Require Alt key (Alt+I for Import, Alt+N for Create Set)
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
  }, [hasOpenModal, activeSet, showLibrary, activeMode, handleOpenImport, handleOpenCreateSet, handleOpenCommandPalette]);
}
