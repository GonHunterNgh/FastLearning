import { useEffect, useCallback, useRef } from 'react';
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
import { detectQuizFastExtension, scrapeQuizletViaExtension } from '../services/extensionBridge.js';
import { toast } from '../services/toast.js';
import { saveSetsAsync } from '../services/storageAdapter.js';
import {
  sleepWithAbort,
  mapQuizletTermsToCards,
  extractQuizletId,
  findExistingQuizletSet,
  buildBatchSetDescription,
  sendQuizletNotification,
} from '../services/batchImportHelpers.js';

function normalizeExtensionCards(rawCards, idPrefix) {
  return (Array.isArray(rawCards) ? rawCards : [])
    .filter((t) => t && String(t.term || '').trim() && String(t.definition || '').trim())
    .map((t, cIdx) => {
      const parsed = parseCardTerm(t.term);
      const headword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || String(t.term).trim());
      let cleanDef = String(t.definition || '').trim();
      let example = t.example || parsed.exampleText || '';
      if (!example && cleanDef) {
        const exMatch = cleanDef.match(/^(?:(.*?)(?:\s*[|\n;–—]\s*|\s+-\s+|\s+))?(?:ví\s*dụ|example|ex)\s*[:：]\s*(.+)$/i);
        if (exMatch && exMatch[2]?.trim()) {
          cleanDef = (exMatch[1] || '').replace(/[|;\-–—\s]+$/, '').trim() || cleanDef;
          example = exMatch[2].trim();
        }
      }
      const initialIpa = t.ipa || parsed.inlineIpa || '';
      return {
        id: `${idPrefix}-${cIdx}`,
        term: headword,
        definition: cleanDef,
        ipa: initialIpa,
        example,
        example_vi: t.example_vi || '',
        isStarred: false,
      };
    });
}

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
  const batchRunIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const activeBatchServerJobIdRef = useRef(null);
  const unsyncedBatchOwnerRef = useRef(null);
  const batchUiDismissedRunIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      batchRunIdRef.current += 1;
      if (batchAbortControllerRef.current) {
        try { batchAbortControllerRef.current.abort(); } catch {}
        batchAbortControllerRef.current = null;
      }
      const pendingJobId = activeBatchServerJobIdRef.current;
      activeBatchServerJobIdRef.current = null;
      if (pendingJobId) cancelQuizletImport(pendingJobId).catch(() => {});
    };
  }, [batchAbortControllerRef]);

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
          const newCards = mapQuizletTermsToCards(importedTerms, `c-${Date.now()}`, parseCardTerm);

          const newSetId = 'set-' + Date.now();
          const finalTitle = activeImportJob.customTitle || result.title || 'Học phần Quizlet mới';
          const singleQid = result.quizlet_id || extractQuizletId(activeImportJob.url);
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
          sendQuizletNotification('🎉 Nhập Quizlet hoàn tất!', {
            body: `Học phần "${finalTitle}" (${newCards.length} từ) đã sẵn sàng để học.`,
            tag: 'quizfast-single-import',
          });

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

    const runId = ++batchRunIdRef.current;
    const ownerId = currentUserRef.current?.id ?? 'guest';
    if (unsyncedBatchOwnerRef.current !== null && unsyncedBatchOwnerRef.current !== ownerId) {
      unsyncedBatchOwnerRef.current = null;
    }

    if (batchAbortControllerRef.current) {
      try { batchAbortControllerRef.current.abort(); } catch {}
    }
    const prevJobId = activeBatchServerJobIdRef.current;
    activeBatchServerJobIdRef.current = null;
    if (prevJobId) cancelQuizletImport(prevJobId).catch(() => {});

    const abortController = new AbortController();
    batchAbortControllerRef.current = abortController;

    const isCurrentRun = () => isMountedRef.current && batchRunIdRef.current === runId;
    const isRunAlive = () =>
      isCurrentRun() &&
      !abortController.signal.aborted &&
      (currentUserRef.current?.id ?? 'guest') === ownerId;
    const canUpdateUi = () => isCurrentRun() && batchUiDismissedRunIdRef.current !== runId;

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

    let ext = { available: false, version: null };
    try {
      ext = await detectQuizFastExtension(300);
    } catch {
      ext = { available: false, version: null };
    }
    if (!isRunAlive()) return;
    const useExtension = Boolean(ext && ext.available);

    for (let i = 0; i < total; i++) {
      if (!isRunAlive()) break;

      const item = items[i];
      const startPercent = Math.max(5, Math.round((i / total) * 100));

      if (canUpdateUi()) {
        setActiveBatchJob((prev) => {
          if (!prev || !isRunAlive()) return prev;
          return {
            ...prev,
            current: i + 1,
            percent: startPercent,
            activeTitle: item.title || `Bộ từ #${i + 1}`,
          };
        });
      }

      const qid = extractQuizletId(item.quizletUrl);
      if (qid && processedQids.has(qid)) continue;
      if (qid) processedQids.add(qid);

      const existingSet = findExistingQuizletSet(setsRef.current, qid, item.quizletUrl);
      if (existingSet) {
        try {
          let mutatedExisting = false;
          if (item.title && item.title !== existingSet.title) {
            if (!isRunAlive()) break;
            const previousSets = setsRef.current;
            const currentSets = previousSets.map((s) => (s.id === existingSet.id ? { ...s, title: item.title } : s));
            setsRef.current = currentSets;
            setSets(currentSets);
            await saveSetsAsync(currentSets, ownerId, previousSets);
            unsyncedBatchOwnerRef.current = ownerId;
            mutatedExisting = true;
            if (!isRunAlive()) break;
          }
          if (selectedFolderId) {
            if (!isRunAlive()) break;
            const updatedFolders = assignSetToFolder(foldersRef.current, selectedFolderId, existingSet.id);
            foldersRef.current = updatedFolders;
            setFolders(updatedFolders);
            saveFolders(updatedFolders);
            if (!mutatedExisting) unsyncedBatchOwnerRef.current = ownerId;
            if (canUpdateUi()) setActiveFolderId(selectedFolderId);
          }
          lastCreatedSetId = existingSet.id;
          completed.push({ id: existingSet.id, title: existingSet.title, count: existingSet.cards?.length || 0 });
          if (canUpdateUi()) {
            toast(`ℹ️ "${existingSet.title}" (${existingSet.cards?.length || 0} thẻ) đã có sẵn trong tài khoản${selectedFolderId ? ' — đã gán vào thư mục' : ''}.`, { type: 'info', duration: 4000 });
          }
        } catch (err) {
          if (!isRunAlive()) break;
          failed.push({ title: item.title || existingSet.title || `Bộ từ #${i + 1}`, url: item.quizletUrl || '', error: err?.message || 'Lỗi lưu bộ từ' });
        }
        continue;
      }

      let usedExtensionThisItem = false;
      try {
        let cards = [];
        let scrapedTitle = '';

        if (useExtension) {
          try {
            const extResult = await scrapeQuizletViaExtension(item.quizletUrl, 60000, abortController.signal);
            if (!isRunAlive()) break;
            if (extResult && Array.isArray(extResult.cards) && extResult.cards.length > 0) {
              usedExtensionThisItem = true;
              scrapedTitle = extResult.title || '';
              cards = normalizeExtensionCards(extResult.cards, `c-${Date.now()}-${i}`);
            }
          } catch (extErr) {
            if (!isRunAlive()) break;
            console.warn(`Extension batch scrape fallback to VPS for ${item.quizletUrl}:`, extErr);
          }
        }

        if (cards.length === 0) {
          const enq = await enqueueQuizletImport(item.quizletUrl, autoGenerateIpa, selectedFolderId || null, abortController.signal);
          if (!isRunAlive()) {
            if (enq?.job_id) cancelQuizletImport(enq.job_id).catch(() => {});
            break;
          }
          activeBatchServerJobIdRef.current = enq?.job_id || null;
          const scraped = await pollQuizletImportUntilDone(enq.job_id, { signal: abortController.signal });
          if (activeBatchServerJobIdRef.current === enq?.job_id) {
            activeBatchServerJobIdRef.current = null;
          }
          if (!isRunAlive()) break;

          if (scraped && scraped.terms && scraped.terms.length > 0) {
            scrapedTitle = scraped.title || '';
            cards = mapQuizletTermsToCards(scraped.terms, `c-${Date.now()}-${i}`, parseCardTerm, { useInlineIpa: true });
          }
        }

        if (cards.length > 0) {
          if (autoGenerateIpa) {
            const missingTerms = cards.filter((c) => !c.ipa).map((c) => c.term);
            if (missingTerms.length > 0) {
              try {
                const phoneticsMap = await fetchBatchPhonetics(missingTerms, abortController.signal);
                if (!isRunAlive()) break;
                cards = cards.map((c) => ({
                  ...c,
                  ipa: c.ipa || phoneticsMap[c.term] || '',
                }));
              } catch {
                if (!isRunAlive()) break;
              }
            }
          }

          if (!isRunAlive()) break;

          const finalTitle = item.title || scrapedTitle || `Học phần ${i + 1}`;
          const newSetId = `set-${Date.now()}-${i}`;
          const newSet = {
            id: newSetId,
            title: finalTitle,
            description: buildBatchSetDescription(item),
            quizletUrl: item.quizletUrl,
            quizletId: qid || undefined,
            createdAt: new Date().toISOString(),
            cards,
          };

          const currentSets = setsRef.current;
          const updatedSets = [newSet, ...currentSets.filter((s) => s.id !== newSetId)];
          setsRef.current = updatedSets;
          setSets(updatedSets);
          await saveSetsAsync(updatedSets, ownerId, currentSets);
          unsyncedBatchOwnerRef.current = ownerId;
          if (!isRunAlive()) break;

          if (selectedFolderId) {
            const updatedFolders = assignSetToFolder(foldersRef.current, selectedFolderId, newSetId);
            foldersRef.current = updatedFolders;
            setFolders(updatedFolders);
            saveFolders(updatedFolders);
            if (canUpdateUi()) setActiveFolderId(selectedFolderId);
          }

          lastCreatedSetId = newSetId;
          completed.push({ id: newSetId, title: finalTitle, count: cards.length });
          if (canUpdateUi()) {
            playSuccessChime();
            toast(`✅ Đã nhập thành công bộ ${i + 1}/${total}: "${finalTitle}" (${cards.length} thẻ)`, { type: 'success', duration: 4000 });
          }
        } else {
          throw new Error('Không trích xuất được từ vựng từ link này');
        }
      } catch (err) {
        if (!isRunAlive()) break;
        console.error(`Lỗi khi nhập ${item.title}:`, err);
        const failItem = { title: item.title || `Bộ từ #${i + 1}`, url: item.quizletUrl || '', error: err.message || 'Lỗi kết nối' };
        failed.push(failItem);
        if (canUpdateUi()) {
          toast(`⚠️ Không thể nhập bộ ${i + 1}: "${failItem.title}" (${failItem.error})`, { type: 'error', duration: 5000 });
        }
      }

      if (!isRunAlive()) break;
      const endPercent = Math.round(((i + 1) / total) * 100);
      if (canUpdateUi()) {
        setActiveBatchJob((prev) => (prev && isRunAlive()
          ? { ...prev, current: i + 1, percent: endPercent, completedSets: [...completed], failedSets: [...failed] }
          : prev));
      }

      if (i < total - 1 && isRunAlive()) {
        const paceMs = usedExtensionThisItem ? 2500 : 1200;
        const slept = await sleepWithAbort(paceMs, abortController.signal);
        if (!slept || !isRunAlive()) break;
      }
    }

    if (!isCurrentRun()) {
      return;
    }

    if (!isRunAlive()) {
      const showAbortUi = canUpdateUi();
      batchRunIdRef.current += 1;
      const jobToCancel = activeBatchServerJobIdRef.current;
      activeBatchServerJobIdRef.current = null;
      if (jobToCancel) cancelQuizletImport(jobToCancel).catch(() => {});
      if (currentUserRef.current && unsyncedBatchOwnerRef.current === (currentUserRef.current.id ?? 'guest')) {
        syncUserData(setsRef.current, foldersRef.current, { immediate: true });
        unsyncedBatchOwnerRef.current = null;
      }
      if (showAbortUi) {
        toast('Đã dừng tiến trình nhập hàng loạt.', { type: 'info' });
        setActiveBatchJob(null);
      }
      return;
    }

    if (completed.length > 0) {
      if (canUpdateUi() && lastCreatedSetId) {
        setActiveId(lastCreatedSetId);
        setActiveSetId(lastCreatedSetId);
      }
      if (currentUserRef.current) {
        syncUserData(setsRef.current, foldersRef.current, { immediate: true });
        unsyncedBatchOwnerRef.current = null;
      }
      if (canUpdateUi()) {
        setActiveBatchJob({
          isBatch: true, status: 'completed', total, current: total, percent: 100,
          completedSets: completed, failedSets: failed, lastSetId: lastCreatedSetId,
        });
        playSuccessChime();
        sendQuizletNotification(`🎉 Hoàn tất nhập ${completed.length}/${total} bộ từ Quizlet!`, {
          body: failed.length > 0 ? `Thành công ${completed.length} bộ, thất bại ${failed.length} bộ.` : `Toàn bộ ${completed.length} bộ thẻ đã sẵn sàng để học.`,
          tag: 'quizfast-batch-import',
        });
        try {
          sessionStorage.setItem(greetingDismissedKey(currentUserRef.current?.id), 'true');
        } catch {}
        setIsDailyGreetingOpen(false);
        if (failed.length > 0) {
          toast(`🎉 Đã nhập ${completed.length}/${total} bộ từ. ⚠️ Thất bại ${failed.length} bộ: ${failed.map((f) => f.title).join(', ')}`, { type: 'warning', duration: 9000 });
        } else {
          toast(`🎉 Đã hoàn tất nhập ${completed.length}/${total} bộ từ Quizlet!`, { type: 'success', duration: 5000 });
        }
      }
    } else {
      if (canUpdateUi()) {
        setActiveBatchJob({
          isBatch: true, status: 'failed', total, current: total, percent: 100,
          completedSets: [], failedSets: failed, error: failed.map((f) => `${f.title}: ${f.error}`).join('; '),
        });
        toast(`❌ Không thể nhập bộ từ nào:\n${failed.map((f) => `• ${f.title}: ${f.error}`).join('\n')}`, { type: 'error', duration: 8000 });
      }
    }
  };

  const handleCancelBatchImport = () => {
    batchRunIdRef.current += 1;
    if (batchAbortControllerRef.current) {
      try { batchAbortControllerRef.current.abort(); } catch {}
      batchAbortControllerRef.current = null;
    }
    const jobToCancel = activeBatchServerJobIdRef.current;
    activeBatchServerJobIdRef.current = null;
    if (jobToCancel) cancelQuizletImport(jobToCancel).catch(() => {});
    if (currentUserRef.current && unsyncedBatchOwnerRef.current === (currentUserRef.current.id ?? 'guest')) {
      syncUserData(setsRef.current, foldersRef.current, { immediate: true });
      unsyncedBatchOwnerRef.current = null;
    }
    toast('Đã dừng tiến trình nhập hàng loạt.', { type: 'info' });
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
    batchUiDismissedRunIdRef.current = batchRunIdRef.current;
    setActiveImportJob(null);
    setActiveBatchJob(null);
  };

  const handleLearnNowImported = (setId) => {
    batchUiDismissedRunIdRef.current = batchRunIdRef.current;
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
