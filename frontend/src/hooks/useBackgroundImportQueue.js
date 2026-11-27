import { useEffect, useCallback } from 'react';
import {
  getQuizletImportStatus,
  cancelQuizletImport,
  enqueueQuizletImport,
  pollQuizletImportUntilDone,
  fetchBatchPhonetics,
} from '../services/api.js';
import {
  setActiveSetId,
  setActiveStudyMode,
  saveFolders,
} from '../services/storage.js';
import { syncUserData } from '../services/auth.js';
import { assignSetToFolder } from '../services/exportFolderEngine.js';
import { parseCardTerm } from '../services/termParser.js';
import { toast } from '../services/toast.js';
import { saveSetsAsync } from '../services/storageAdapter.js';

export function useBackgroundImportQueue({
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
}) {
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

  return {
    playSuccessChime,
    handleStartImportJob,
    handleStartBatchImport,
    handleCancelBatchImport,
    handleCancelImportJob,
    handleDismissImportToast,
    handleLearnNowImported,
  };
}
