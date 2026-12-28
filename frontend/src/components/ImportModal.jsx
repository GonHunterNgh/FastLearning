import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Link2,
  FileText,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Loader2,
  FileSpreadsheet,
  ExternalLink,
  Clipboard,
  Folder,
  Brain,
  BookOpen,
  Lightbulb,
  Ban,
  Home,
  Clock,
  ListOrdered,
  Rocket,
} from 'lucide-react';
import {
  enqueueQuizletImport,
  pollQuizletImportUntilDone,
  fetchBatchPhonetics,
  parseGoogleSheet,
} from '../services/api';
import { parseImportText, parseImportTextAsync, parseQuizletSlug } from '../services/importParser';
export { parseQuizletSlug };
import { parseCardTerm } from '../services/termParser';
import { detectQuizFastExtension, scrapeQuizletViaExtension } from '../services/extensionBridge';
import { useModalGuards } from '../hooks/useModalGuards';
import { buildChatGPTVocabPrompt } from '../services/chatgptPromptBuilder';
import { toast } from '../services/toast';
import { runBatchFillExamples } from '../services/batchExampleRunner.js';

const ENGLISH_LEARNER_TIPS = [
  {
    icon: '💡',
    title: 'Từ vựng kỳ thú',
    text: 'Từ "rhythm" là từ tiếng Anh dài nhất không chứa bất kỳ nguyên âm nào (a, e, i, o, u)!',
  },
  {
    icon: '🧠',
    title: 'Mẹo ghi nhớ siêu tốc',
    text: 'Não bộ nhớ từ vựng lâu hơn 80% khi bạn vừa nhìn mặt chữ vừa nghe phát âm và đọc câu ví dụ.',
  },
  {
    icon: '⏱️',
    title: 'Sức mạnh 15 phút mỗi ngày',
    text: 'Chỉ cần 15 phút lướt flashcard ngắt quãng mỗi ngày là đủ để bạn làm chủ 3.000 từ vựng sau 1 năm.',
  },
  {
    icon: '🎯',
    title: 'Kỷ lục từ điển',
    text: 'Từ "set" trong từ điển Oxford có tới hơn 430 nghĩa khác nhau – đây là từ đa nghĩa nhất tiếng Anh!',
  },
  {
    icon: '🎧',
    title: 'Bí quyết luyện nghe',
    text: 'Tập đoán nghĩa và nghe phát âm trước khi lật mặt thẻ sẽ giúp tai bạn bắt âm tiếng Anh nhạy hơn rất nhiều.',
  },
  {
    icon: '⭐️',
    title: 'Ôn tập thông minh',
    text: 'Khi gặp từ lạ hoặc khó nhớ, hãy bấm dấu ⭐️ sao để hệ thống xếp vào danh sách ưu tiên ôn tập nhé!',
  },
];

export default function ImportModal({
  isOpen,
  onClose,
  onImportSet,
  onOpenSettings,
  folders = [],
  sets = [],
  activeFolderId = null,
  activeImportJob = null,
  onStartImportJob,
  onStartBatchImport,
  onCancelImportJob,
  onCreateFolder,
}) {
  const [activeTab, setActiveTab] = useState('scrape'); // 'scrape' | 'text' | 'ai' | 'sheet'
  const [setTitle, setSetTitle] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || folders[0]?.id || '');
  const [newFolderName, setNewFolderName] = useState('');

  // Đếm live: chỉ tính bộ từ còn tồn tại, tránh hiện số ảo từ setIds gãy
  const liveSetIds = React.useMemo(() => new Set((sets || []).map((s) => s.id)), [sets]);

  React.useEffect(() => {
    if (isOpen) {
      setSelectedFolderId(activeFolderId || folders[0]?.id || '');
    }
  }, [isOpen, activeFolderId, folders]);

  React.useEffect(() => {
    if (isOpen && !selectedFolderId && folders.length > 0) {
      setSelectedFolderId(activeFolderId || folders[0]?.id || '');
    }
  }, [isOpen, folders, activeFolderId, selectedFolderId]);
  const [setDescription, setSetDescription] = useState('');

  const handleQuickCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || typeof onCreateFolder !== 'function') return;
    const res = onCreateFolder(trimmed);
    if (res && res.id) setSelectedFolderId(res.id);
    setNewFolderName('');
  };
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [autoGenerateIpa, setAutoGenerateIpa] = useState(true);
  const [autoGenerateExamples, setAutoGenerateExamples] = useState(false);

  // Tab 1: Scrape Quizlet
  const [quizletUrl, setQuizletUrl] = useState('');
  const [extStatus, setExtStatus] = useState({ checked: false, available: false, version: null });
  const [isGuideExpanded, setIsGuideExpanded] = useState(true);
  const [copiedExtUrl, setCopiedExtUrl] = useState(false);
  const [isRecheckingExt, setIsRecheckingExt] = useState(false);
  const copyFeedbackTimerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    detectQuizFastExtension(300)
      .then((res) => {
        if (!active) return;
        setExtStatus({
          checked: true,
          available: Boolean(res?.available),
          version: res?.version || null,
        });
      })
      .catch(() => {
        if (!active) return;
        setExtStatus({ checked: true, available: false, version: null });
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const recheckExtension = async () => {
    setIsRecheckingExt(true);
    try {
      const res = await detectQuizFastExtension(400);
      const available = Boolean(res?.available);
      setExtStatus({
        checked: true,
        available,
        version: res?.version || null,
      });
      if (available) {
        toast(`✅ Extension QuizFast v${res.version || '1.7.2'} đã sẵn sàng!`, { type: 'success' });
      } else {
        toast('Chưa phát hiện Extension trên tab này. Nếu bạn vừa cài xong, hãy tải lại trang (F5) rồi bấm kiểm tra lại nhé!', { type: 'info' });
      }
    } catch {
      setExtStatus({ checked: true, available: false, version: null });
    } finally {
      setIsRecheckingExt(false);
    }
  };

  const handleCopyChromeExtensions = async () => {
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText('chrome://extensions');
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (copied) {
      setCopiedExtUrl(true);
      if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = setTimeout(() => setCopiedExtUrl(false), 2000);
    } else {
      toast('Không tự sao chép được — bạn hãy tự gõ hoặc copy: chrome://extensions', { type: 'info' });
    }
  };

  const detectedUrls = React.useMemo(() => {
    if (!quizletUrl.trim()) return [];
    // Bắt link Quizlet kể cả khi được dán lẫn trong đoạn văn bản tùy ý
    const matches = quizletUrl.match(/(?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)?quizlet\.com\/[^\s"',<>]+/gi) || [];
    const seenQids = new Set();
    const uniqueUrls = [];
    for (const raw of matches) {
      // Cắt bỏ dấu câu dính kèm ở cuối link do copy từ chat/câu văn
      const cleanedRaw = raw.replace(/[.,;:!?)\"\'\]}>]+$/, '').trim();
      if (!cleanedRaw) continue;
      const u = cleanedRaw.startsWith('http') ? cleanedRaw : `https://${cleanedRaw}`;
      const qidMatch = u.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)/);
      if (qidMatch) {
        const qid = qidMatch[1];
        if (seenQids.has(qid)) continue;
        seenQids.add(qid);
      }
      uniqueUrls.push(u);
    }
    return uniqueUrls;
  }, [quizletUrl]);

  // Tự động gợi ý tên học phần từ slug của link Quizlet nếu người dùng chưa đặt tên
  const lastAutoTitleRef = useRef('');
  useEffect(() => {
    if (detectedUrls.length === 1) {
      const suggested = parseQuizletSlug(detectedUrls[0]);
      if (suggested && (!setTitle.trim() || setTitle.trim() === lastAutoTitleRef.current)) {
        setSetTitle(suggested);
        lastAutoTitleRef.current = suggested;
      }
    }
  }, [detectedUrls]);

  // Tab 2: Quizlet Text Export
  const [rawText, setRawText] = useState('');
  const [termSeparator, setTermSeparator] = useState('\t'); // Tab by default
  const [cardSeparator, setCardSeparator] = useState('\n'); // Newline by default
  const [previewData, setPreviewData] = useState({ cards: [], errors: [], isParsing: false });
  const parseAbortRef = useRef(null);
  const parseGenerationTokenRef = useRef(0);

  // Debounced non-blocking parse để tránh input lag trên Mobile (iPhone & Android)
  useEffect(() => {
    if (!rawText.trim()) {
      setPreviewData({ cards: [], errors: [], isParsing: false });
      return;
    }

    setPreviewData((prev) => ({ ...prev, isParsing: true }));
    const currentGen = ++parseGenerationTokenRef.current;
    if (parseAbortRef.current) {
      parseAbortRef.current.abort();
    }
    const ac = new AbortController();
    parseAbortRef.current = ac;

    const timer = setTimeout(async () => {
      try {
        const res = await parseImportTextAsync(rawText, termSeparator, cardSeparator, {
          chunkSize: 100,
          signal: ac.signal,
        });
        if (parseGenerationTokenRef.current === currentGen && !ac.signal.aborted) {
          setPreviewData({ cards: res.cards, errors: res.errors, isParsing: false });
        }
      } catch {
        if (parseGenerationTokenRef.current === currentGen) {
          setPreviewData((prev) => ({ ...prev, isParsing: false }));
        }
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [rawText, termSeparator, cardSeparator]);

  // Tab 3: AI ChatGPT Generator
  const [aiTopic, setAiTopic] = useState('');
  const [aiLevel, setAiLevel] = useState('B1 - B2');
  const [aiCount, setAiCount] = useState(20);
  const [aiHasOpened, setAiHasOpened] = useState(false);


  // Tab 4: Google Sheets
  const [sheetUrl, setSheetUrl] = useState('');
  const [isScanningSheet, setIsScanningSheet] = useState(false);
  const [sheetData, setSheetData] = useState(null);
  const [selectedSheetItemIds, setSelectedSheetItemIds] = useState(new Set());
  const [sheetImportProgress, setSheetImportProgress] = useState({
    isImporting: false,
    current: 0,
    total: 0,
    activeTitle: '',
  });

  // Fun & Smooth Import Theater States
  const [importPercent, setImportPercent] = useState(15);
  const [importStatusText, setImportStatusText] = useState('Đang mở sách và tìm kiếm từ vựng...');
  const [activeTipIdx, setActiveTipIdx] = useState(0);
  const abortControllerRef = useRef(null);
  const progressTimerRef = useRef(null);
  const tipTimerRef = useRef(null);

  const isMountedRef = useRef(true);
  const hasClosedRef = useRef(false);
  const initialJobStatusRef = useRef(activeImportJob?.status || null);
  const handledJobIdRef = useRef(null);

  // Clean up timers on unmount or modal close
  useEffect(() => {
    isMountedRef.current = true;
    hasClosedRef.current = false;
    return () => {
      isMountedRef.current = false;
      hasClosedRef.current = true;
      if (progressTimerRef.current) clearInterval(progressTimerRef.current);
      if (tipTimerRef.current) clearInterval(tipTimerRef.current);
      if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, []);

  // Watch activeImportJob lifecycle (queued/processing -> completed/failed)
  useEffect(() => {
    if (!activeImportJob || activeImportJob.status === 'queued' || activeImportJob.status === 'processing') {
      initialJobStatusRef.current = null;
      if (activeImportJob?.job_id && handledJobIdRef.current !== activeImportJob.job_id) {
        handledJobIdRef.current = null;
      }
      if (!activeImportJob) return;
    }

    if (activeImportJob.status === 'completed') {
      setIsLoading(false);
      // Nếu job đã completed từ trước khi mở modal này, bỏ qua để user có thể nhập tiếp
      if (initialJobStatusRef.current === 'completed') {
        return;
      }
      const currentJobId = activeImportJob.job_id || activeImportJob.id || 'completed';
      if (handledJobIdRef.current === currentJobId) {
        return;
      }
      handledJobIdRef.current = currentJobId;

      const timer = setTimeout(() => {
        if (isMountedRef.current && !hasClosedRef.current && typeof onClose === 'function') {
          hasClosedRef.current = true;
          onClose();
        }
      }, 900);
      return () => clearTimeout(timer);
    }

    if (activeImportJob.status === 'failed') {
      setIsLoading(false);
      stopImportProgress();
      setErrorMsg(activeImportJob.error || 'Cào học phần thất bại. Vui lòng kiểm tra lại link hoặc dùng tab Dán danh sách từ.');
    }
  }, [activeImportJob?.status, activeImportJob?.error, onClose]);

  const startImportProgressAnimation = (initialMsg = 'Đang mở sách và tìm kiếm từ vựng...') => {
    setIsLoading(true);
    setImportPercent(15);
    setImportStatusText(initialMsg);
    setActiveTipIdx(Math.floor(Math.random() * ENGLISH_LEARNER_TIPS.length));

    abortControllerRef.current = new AbortController();

    const startTime = Date.now();
    if (progressTimerRef.current) clearInterval(progressTimerRef.current);
    if (tipTimerRef.current) clearInterval(tipTimerRef.current);

    // Rotate tips every 3 seconds
    tipTimerRef.current = setInterval(() => {
      setActiveTipIdx((prev) => (prev + 1) % ENGLISH_LEARNER_TIPS.length);
    }, 3000);

    // Smoothly tick progress percentage & friendly messages
    progressTimerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000;
      if (elapsed < 2.5) {
        setImportPercent(Math.min(38, Math.round(15 + elapsed * 9)));
        setImportStatusText('📚 Đang đọc từ vựng từ Quizlet...');
      } else if (elapsed < 6) {
        setImportPercent(Math.min(68, Math.round(38 + (elapsed - 2.5) * 8.5)));
        setImportStatusText('🧠 Đang nạp từ vựng và câu ví dụ vào phòng học...');
      } else if (elapsed < 10) {
        setImportPercent(Math.min(88, Math.round(68 + (elapsed - 6) * 5)));
        setImportStatusText('🎙️ Đang gắn phiên âm IPA chuẩn giọng bản xứ...');
      } else {
        setImportPercent(Math.min(96, Math.round(88 + (elapsed - 10) * 1.5)));
        setImportStatusText('✨ Sắp xong rồi! Đang chuẩn bị bộ thẻ xịn sò cho bạn...');
      }
    }, 400);
  };

  const finishImportProgressAnimation = () => {
    if (progressTimerRef.current) clearInterval(progressTimerRef.current);
    if (tipTimerRef.current) clearInterval(tipTimerRef.current);
    setImportPercent(100);
    setImportStatusText('🎉 Hoàn tất 100%! Đang mở học phần...');
  };

  const stopImportProgress = () => {
    if (progressTimerRef.current) clearInterval(progressTimerRef.current);
    if (tipTimerRef.current) clearInterval(tipTimerRef.current);
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsLoading(false);
    setImportPercent(0);
    setErrorMsg('Đã dừng thao tác.');
  };

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  // Tab 1 Scrape Action (with FIFO Queue & Concurrency = 1)
  const handleScrapeQuizlet = async () => {
    if (!selectedFolderId) {
      setErrorMsg('Vui lòng chọn hoặc tạo một thư mục lưu trữ cho học phần.');
      return;
    }

    if (!quizletUrl.trim()) {
      setErrorMsg('Vui lòng nhập link học phần Quizlet.');
      return;
    }

    if (detectedUrls.length > 1) {
      const userPrefix = setTitle.trim();
      const items = detectedUrls.map((url, idx) => {
        const qidMatch = url.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)(?:\/([a-zA-Z0-9_-]+))?/);
        let rawSlug = qidMatch && qidMatch[2] ? qidMatch[2] : '';
        // Loại bỏ hậu tố thừa -flash-cards, format slug thành tên đẹp
        rawSlug = rawSlug.replace(/[-_]?(flash[-_]?cards|flashcards)$/i, '');
        const slug = rawSlug.replace(/[-_]+/g, ' ').trim();
        const baseTitle = slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : `Bài ${idx + 1}`;
        const finalItemTitle = userPrefix ? `${userPrefix} - ${baseTitle}` : baseTitle;
        return {
          id: `qz-batch-${Date.now()}-${idx}`,
          title: finalItemTitle,
          quizletUrl: url,
        };
      });

      if (onStartBatchImport) {
        initialJobStatusRef.current = null;
        handledJobIdRef.current = null;
        onStartBatchImport({
          items,
          selectedFolderId: selectedFolderId || null,
          autoGenerateIpa,
        });
        onClose();
        return;
      }
    }

    setErrorMsg('');
    setSuccessMsg('');
    setIsLoading(true);
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const runController = new AbortController();
    abortControllerRef.current = runController;
    const isRunCancelled = () => runController.signal.aborted || abortControllerRef.current !== runController;

    let targetUrl = (detectedUrls[0] || quizletUrl).trim();
    if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
      targetUrl = `https://${targetUrl}`;
    }

    try {
      const qidMatch = targetUrl.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)/);
      const quizletId = qidMatch ? qidMatch[1] : '';
      const finalTitle = setTitle.trim() || 'Học phần Quizlet mới';
      const baseDesc = setDescription.trim();
      const quizletDesc = baseDesc ? `${baseDesc} [quizlet:${quizletId}]` : (quizletId ? `[quizlet:${quizletId}]` : '');

      // Flow B: Ưu tiên trích xuất qua QuizFast Extension (chạy bằng trình duyệt thật của user) nếu đã cài
      try {
        const ext = await detectQuizFastExtension(300);
        if (isRunCancelled()) return;
        if (ext && ext.available) {
          const extResult = await scrapeQuizletViaExtension(targetUrl, 60000, runController.signal);
          if (isRunCancelled()) return;
          if (extResult && Array.isArray(extResult.cards) && extResult.cards.length > 0) {
            let cards = extResult.cards.map((t, cIdx) => {
              const parsed = parseCardTerm(t.term);
              const headword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || t.term);
              let cleanDef = String(t.definition || '').trim();
              let example = t.example || parsed.exampleText || '';
              if (!example && cleanDef) {
                const exMatch = cleanDef.match(/^(?:([\s\S]*?)(?:\s*[|\n;–—]\s*|\s+-\s+|\s+))?(?:ví\s*dụ|example|ex)\s*[:：]\s*([\s\S]+)$/i);
                if (exMatch && exMatch[2]?.trim()) {
                  cleanDef = (exMatch[1] || '').replace(/[|;\-–—\s]+$/, '').trim() || cleanDef;
                  example = exMatch[2].trim();
                }
              }
              const initialIpa = t.ipa || parsed.inlineIpa || '';
              return {
                id: 'c-' + Date.now() + '-' + cIdx,
                term: headword,
                definition: cleanDef,
                ipa: initialIpa,
                example,
                example_vi: '',
                isStarred: false,
              };
            });

            if (autoGenerateIpa) {
              const missingTerms = cards.filter((c) => !c.ipa).map((c) => c.term);
              if (missingTerms.length > 0) {
                try {
                  const phoneticsMap = await fetchBatchPhonetics(missingTerms);
                  if (isRunCancelled()) return;
                  cards = cards.map((c) => ({
                    ...c,
                    ipa: c.ipa || phoneticsMap[c.term] || '',
                  }));
                } catch {
                  if (isRunCancelled()) return;
                  // Bỏ qua lỗi lấy IPA, vẫn lưu thẻ thành công
                }
              }
            }

            if (isRunCancelled()) return;
            const resolvedTitle = setTitle.trim() || extResult.title || finalTitle;
            onImportSet(
              {
                id: 'set-' + Date.now(),
                title: resolvedTitle,
                description: quizletDesc,
                createdAt: new Date().toISOString(),
                cards,
              },
              selectedFolderId || null
            );
            toast(`Đã nhập ${cards.length} từ qua Extension QuizFast!`, { type: 'success' });
            setIsLoading(false);
            onClose();
            return;
          }
        }
      } catch (extErr) {
        if (isRunCancelled()) return;
        console.warn('Extension Quizlet scrape fallback to VPS:', extErr);
      }

      if (isRunCancelled()) return;
      const enqueueData = await enqueueQuizletImport(
        targetUrl,
        autoGenerateIpa,
        selectedFolderId || null
      );

      setIsLoading(false);

      if (onStartImportJob) {
        initialJobStatusRef.current = null;
        handledJobIdRef.current = null;
        onStartImportJob({
          ...enqueueData,
          url: targetUrl,
          folder_id: selectedFolderId || null,
          auto_ipa: autoGenerateIpa,
          customTitle: finalTitle,
          customDesc: quizletDesc,
        });
      }
    } catch (err) {
      setIsLoading(false);
      setErrorMsg(err.message || 'Lỗi thêm học phần vào hàng đợi Quizlet.');
    }
  };

  // Tab 2 Text Export Action
  const handleImportText = async () => {
    if (!selectedFolderId) {
      setErrorMsg('Vui lòng chọn hoặc tạo một thư mục lưu trữ cho học phần.');
      return;
    }

    setErrorMsg('');
    const parsed = (previewData.cards.length > 0 && !previewData.isParsing)
      ? previewData.cards
      : parseImportText(rawText, termSeparator, cardSeparator);
    if (parsed.length === 0) {
      setErrorMsg('Không thể nhận diện từ vựng. Vui lòng kiểm tra lại định dạng phân cách.');
      return;
    }

    setIsLoading(true);
    try {
      let cards = parsed;
      if (autoGenerateIpa) {
        const terms = parsed.map((c) => c.term);
        const phoneticsMap = await fetchBatchPhonetics(terms);
        cards = parsed.map((c) => ({
          ...c,
          ipa: phoneticsMap[c.term] || '',
        }));
      } else {
        cards = parsed.map((c) => ({
          ...c,
          ipa: '',
        }));
      }

      if (autoGenerateExamples && cards.some((c) => !c.example || !c.example.trim())) {
        try {
          const batchRes = await runBatchFillExamples(cards);
          if (batchRes && batchRes.patchedCards) {
            cards = batchRes.patchedCards;
          }
        } catch (bErr) {
          console.warn('Auto batch fill examples error during import:', bErr);
        }
      }

      const finalTitle = setTitle.trim() || `Học phần mới (${cards.length} từ)`;
      onImportSet(
        {
          id: 'set-' + Date.now(),
          title: finalTitle,
          description: setDescription.trim() || '',
          createdAt: new Date().toISOString(),
          cards,
        },
        selectedFolderId || null
      );

      onClose();
    } catch (err) {
      console.error('Import error:', err);
      setErrorMsg('Lỗi khi xử lý từ vựng.');
    } finally {
      setIsLoading(false);
    }
  };

  // Tab 3 AI ChatGPT Action
  const handleOpenAiChatGPT = async () => {
    if (!aiTopic.trim()) {
      setErrorMsg('Vui lòng nhập chủ đề từ vựng bạn muốn tạo.');
      return;
    }
    setErrorMsg('');
    const prompt = buildChatGPTVocabPrompt(aiTopic.trim(), aiLevel, aiCount);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(prompt);
      }
    } catch (e) {
      console.warn('Clipboard write error:', e);
    }
    const encoded = encodeURIComponent(prompt);
    window.open(`https://chatgpt.com/?q=${encoded}`, '_blank');
    setAiHasOpened(true);
    if (!setTitle.trim()) {
      setSetTitle(`Từ vựng: ${aiTopic.trim()} (${aiLevel})`);
    }
    toast('Đã sao chép prompt và mở ChatGPT! Hãy gửi câu hỏi và copy bảng kết quả quay lại đây dán vào.', { type: 'success' });
  };

  const handlePasteIntoRawText = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setRawText(text);
          toast('Đã dán dữ liệu thành công!', { type: 'success' });
          return;
        }
      }
      toast('Bộ nhớ tạm đang trống hoặc chưa cấp quyền. Vui lòng bấm giữ hoặc Ctrl+V để dán.', { type: 'info' });
    } catch {
      toast('Trình duyệt chưa cho phép truy cập clipboard tự động. Vui lòng ấn giữ vào ô text để dán.', { type: 'info' });
    }
  };

  // Tab 4 Google Sheets Scan Action
  const handleScanSheet = async () => {
    if (!sheetUrl.trim()) {
      setErrorMsg('Vui lòng nhập link Google Sheet.');
      return;
    }

    setIsScanningSheet(true);
    setErrorMsg('');
    setSuccessMsg('');
    setSheetData(null);

    try {
      const data = await parseGoogleSheet(sheetUrl.trim());
      if (!data || !data.items || data.items.length === 0) {
        throw new Error('Không tìm thấy link học phần Quizlet nào trong Google Sheet này.');
      }
      setSheetData(data);
      setSelectedSheetItemIds(new Set(data.items.map((it) => it.id)));
    } catch (err) {
      console.error('Scan sheet error:', err);
      setErrorMsg(err.message || 'Lỗi khi quét Google Sheet.');
    } finally {
      setIsScanningSheet(false);
    }
  };

  const handleToggleSelectSheetItem = (id) => {
    setSelectedSheetItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleToggleSelectAllSheetItems = () => {
    if (!sheetData || !sheetData.items) return;
    if (selectedSheetItemIds.size === sheetData.items.length) {
      setSelectedSheetItemIds(new Set());
    } else {
      setSelectedSheetItemIds(new Set(sheetData.items.map((it) => it.id)));
    }
  };

  // Tab 4 Batch Import Action
  const handleBatchImportSheet = async () => {
    if (!selectedFolderId) {
      setErrorMsg('Vui lòng chọn hoặc tạo một thư mục lưu trữ cho học phần.');
      return;
    }

    if (!sheetData || !sheetData.items) return;
    const itemsToImport = sheetData.items.filter((it) => selectedSheetItemIds.has(it.id));
    if (itemsToImport.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất 1 học phần để nhập.');
      return;
    }

    if (onStartBatchImport) {
      onStartBatchImport({
        items: itemsToImport,
        selectedFolderId: selectedFolderId || null,
        autoGenerateIpa,
      });
      onClose();
      return;
    }

    setIsLoading(true);
    setErrorMsg('');
    setSheetImportProgress({
      isImporting: true,
      current: 0,
      total: itemsToImport.length,
      activeTitle: itemsToImport[0].title,
    });

    const importedSets = [];
    const errors = [];

    try {
      for (let i = 0; i < itemsToImport.length; i++) {
        const item = itemsToImport[i];
        setSheetImportProgress({
          isImporting: true,
          current: i + 1,
          total: itemsToImport.length,
          activeTitle: item.title,
        });

        try {
          const enq = await enqueueQuizletImport(item.quizletUrl, autoGenerateIpa, selectedFolderId || null);
          const scraped = await pollQuizletImportUntilDone(enq.job_id);
          if (scraped && scraped.terms && scraped.terms.length > 0) {
            let cards = scraped.terms.map((t, cIdx) => {
              const parsed = parseCardTerm(t.term);
              const headword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || t.term);
              const example = t.example || parsed.exampleText || '';
              const initialIpa = t.ipa || parsed.inlineIpa || '';
              return {
                id: 'c-' + Date.now() + '-' + i + '-' + cIdx,
                term: headword,
                definition: t.definition,
                ipa: initialIpa,
                example,
                example_vi: '',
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
                  // Ignore phonetics fetch error
                }
              }
            }

            const finalTitle = item.title || scraped.title || `Học phần ${i + 1}`;
            importedSets.push({
              id: 'set-' + Date.now() + '-' + i,
              title: finalTitle,
              description: item.date
                ? `Ngày: ${item.date} • ${item.tabName || ''} • Từ Google Sheet: ${sheetData.sheetTitle}`
                : `${item.tabName || ''} • Từ Google Sheet: ${sheetData.sheetTitle}`.trim(),
              createdAt: new Date().toISOString(),
              cards,
            });
          }
        } catch (itemErr) {
          console.error(`Error importing ${item.title}:`, itemErr);
          errors.push(`${item.title}: ${itemErr.message}`);
        }

        // Polite delay (1.5s) between scrapes
        if (i < itemsToImport.length - 1) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }

      if (importedSets.length > 0) {
        onImportSet(importedSets, selectedFolderId || null);
        onClose();
      } else {
        throw new Error('Không thể nhập học phần nào. ' + errors.join('; '));
      }
    } catch (err) {
      console.error('Batch import error:', err);
      setErrorMsg(err.message || 'Lỗi khi nhập học phần từ Google Sheet.');
    } finally {
      setIsLoading(false);
      setSheetImportProgress({
        isImporting: false,
        current: 0,
        total: 0,
        activeTitle: '',
      });
    }
  };

  const previewCards = previewData.cards;

  const isJobRunning = Boolean(activeImportJob && (activeImportJob.status === 'queued' || activeImportJob.status === 'processing'));
  const isJobCompleted = Boolean(activeImportJob && activeImportJob.status === 'completed' && initialJobStatusRef.current !== 'completed');
  const showTheater = Boolean(isLoading || isJobRunning || isJobCompleted);
  const displayPercent = isJobCompleted
    ? 100
    : (activeImportJob?.progress_percent != null
        ? activeImportJob.progress_percent
        : importPercent);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Thêm học phần từ vựng mới</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        {/* 3 Tabs Chuẩn Import Nguồn Ngoài */}
        <div className="modal-tabs">
          <button
            className={`modal-tab-btn ${activeTab === 'scrape' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('scrape');
              setErrorMsg('');
            }}
          >
            <Link2 size={16} />
            <span>Link Quizlet</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'text' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('text');
              setErrorMsg('');
            }}
          >
            <FileText size={16} />
            <span>Dán danh sách từ</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'ai' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('ai');
              setErrorMsg('');
            }}
          >
            <Sparkles size={16} />
            <span>Tạo bộ từ (ChatGPT)</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'sheet' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('sheet');
              setErrorMsg('');
            }}
          >
            <FileSpreadsheet size={16} />
            <span>Google Sheets (Danh sách link)</span>
          </button>
        </div>


        <div className="modal-body">
          {showTheater ? (
            <div className="import-theater-container">
              {/* Queue Status Banner with Position & ETA Badges */}
              {activeImportJob && (
                <div className="queue-status-banner">
                  <div className="queue-badge-row">
                    {isJobCompleted ? (
                      <span className="queue-badge queue-badge-processing" style={{ background: '#10b981', color: '#fff' }}>
                        <CheckCircle2 size={14} /> Hoàn tất 100%
                      </span>
                    ) : activeImportJob.position === 0 ? (
                      <span className="queue-badge queue-badge-processing">
                        <Sparkles size={14} className="spin-animate" /> Đang xử lý
                      </span>
                    ) : (
                      <span className="queue-badge queue-badge-waiting">
                        <ListOrdered size={14} /> Hàng đợi: Vị trí #{activeImportJob.position}
                      </span>
                    )}
                    {!isJobCompleted && (
                      <span className="queue-badge queue-badge-eta">
                        <Clock size={14} /> Dự kiến: ~{activeImportJob.eta_seconds || 8}s
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Mascot / Avatar with Glowing Pulse Rings */}
              <div className="import-theater-mascot-box">
                <div className="import-theater-pulse-ring"></div>
                <div className="import-theater-pulse-ring delay-1"></div>
                <div className="import-theater-avatar">
                  <Sparkles size={36} className="import-theater-icon animate-bounce-subtle" />
                </div>
              </div>

              {/* Header Title & Learner-Friendly Status */}
              <h3 className="import-theater-title">
                {isJobCompleted
                  ? '🎉 Nhập học phần thành công!'
                  : (activeImportJob?.position > 0
                      ? 'Đang trong hàng đợi xử lý Quizlet'
                      : 'Đang chuẩn bị bộ thẻ học cho bạn')}
              </h3>
              <div className="import-theater-status-box">
                <span className="import-theater-status-dot"></span>
                <p className="import-theater-status-text">
                  {isJobCompleted
                    ? 'Đang hoàn tất và mở bộ thẻ mới...'
                    : (activeImportJob?.progress_msg || importStatusText)}
                </p>
              </div>

              {/* Progress Card with Percentage & Animated Bar */}
              <div className="import-theater-progress-card">
                <div className="import-theater-progress-header">
                  <span className="import-theater-progress-label">
                    {activeImportJob?.position > 0 && !isJobCompleted ? 'Đang xếp hàng chờ đến lượt' : 'Tiến trình nạp bài'}
                  </span>
                  <span className="import-theater-percent-badge">
                    {activeImportJob?.position > 0 && !isJobCompleted ? `Vị trí #${activeImportJob.position}` : `${displayPercent}%`}
                  </span>
                </div>
                <div className="import-theater-bar-bg">
                  <div
                    className={`import-theater-bar-fill ${activeImportJob?.position > 0 && !isJobCompleted ? 'queue-waiting-bar' : ''}`}
                    style={{ width: activeImportJob?.position > 0 && !isJobCompleted ? '100%' : `${displayPercent}%` }}
                  >
                    <div className="import-theater-bar-shimmer"></div>
                  </div>
                </div>
              </div>

              {/* Fun Facts / English Tips Carousel */}
              <div className="import-fun-tip-box" key={activeTipIdx}>
                <div className="import-fun-tip-header">
                  <span className="import-fun-tip-icon">{ENGLISH_LEARNER_TIPS[activeTipIdx].icon}</span>
                  <span className="import-fun-tip-tag">{ENGLISH_LEARNER_TIPS[activeTipIdx].title}</span>
                  <span className="import-fun-tip-sub">Mẹo học nhanh trong lúc chờ</span>
                </div>
                <p className="import-fun-tip-content">{ENGLISH_LEARNER_TIPS[activeTipIdx].text}</p>
              </div>

              {/* Action Buttons: Return Home (Background) & Cancel */}
              <div className="import-theater-actions queue-action-buttons">
                <button
                  type="button"
                  className="btn btn-primary import-theater-home-btn"
                  onClick={() => {
                    setIsLoading(false);
                    onClose();
                  }}
                  title="Trở về trang chủ để tiếp tục học hoặc làm việc khác. Tiến trình sẽ tiếp tục chạy ngầm!"
                >
                  <Home size={16} />
                  <span>Trở về trang chủ (Chạy ngầm)</span>
                </button>

                <button
                  type="button"
                  className="btn btn-secondary import-theater-cancel-btn"
                  onClick={() => {
                    if (activeImportJob?.job_id && onCancelImportJob) {
                      onCancelImportJob(activeImportJob.job_id);
                    }
                    stopImportProgress();
                  }}
                  title="Dừng thao tác nếu không muốn tiếp tục chờ"
                >
                  <Ban size={15} />
                  <span>Hủy tiến trình</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {errorMsg && (
                <div
                  style={{
                    background: 'rgba(255, 82, 99, 0.15)',
                    border: '1px solid var(--accent-red)',
                    color: '#ff8591',
                    padding: '12px 16px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                    <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>{errorMsg}</div>
                  </div>
                  {activeTab === 'scrape' && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingLeft: '28px' }}>
                      <a
                        href="/extension/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary btn-sm"
                        style={{
                          fontSize: '12px',
                          fontWeight: 600,
                          textDecoration: 'none',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Tải Extension (Nhập 1 chạm)
                      </a>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setActiveTab('text');
                          setErrorMsg('');
                        }}
                        style={{
                          fontSize: '12px',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        📋 Dán text Quizlet ngay
                      </button>
                    </div>
                  )}
                </div>
              )}

          {/* Common Set Metadata & Folder Selection - Dual Platform Responsive */}
          <div className={`import-meta-grid ${activeTab === 'sheet' ? 'single-col' : ''}`}>
            {activeTab !== 'sheet' && (
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label import-meta-label">
                  <span>Tên học phần (*)</span>
                </label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ví dụ: Từ vựng IELTS Writing Task 2..."
                  value={setTitle}
                  onChange={(e) => setSetTitle(e.target.value)}
                />
              </div>
            )}

            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label import-meta-label">
                <Folder size={15} style={{ color: '#4255ff', flexShrink: 0 }} />
                <span>Thư mục lưu trữ <span style={{ color: '#ef4444' }}>*</span></span>
              </label>
               {folders.length === 0 ? (
                 <div style={{ display: 'flex', gap: 8 }}>
                   <input
                     className="form-input"
                     placeholder="Nhập tên thư mục mới..."
                     value={newFolderName}
                     onChange={(e) => setNewFolderName(e.target.value)}
                     onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleQuickCreateFolder(); } }}
                   />
                   <button type="button" className="btn btn-secondary" onClick={handleQuickCreateFolder} style={{ whiteSpace: 'nowrap' }}>
                     Tạo thư mục
                   </button>
                 </div>
               ) : (
                 <select
                   className="form-input"
                   value={selectedFolderId}
                   onChange={(e) => setSelectedFolderId(e.target.value)}
                   style={{ cursor: 'pointer' }}
                 >
                   {folders.map((f) => (
                     <option key={f.id} value={f.id}>
                       📁 {f.name} ({(f.setIds || []).filter((id) => liveSetIds.has(id)).length} học phần)
                     </option>
                   ))}
                 </select>
               )}
            </div>
          </div>


          {/* TAB AI: ChatGPT Vocab Generator */}
          {activeTab === 'ai' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  background: 'var(--bg-secondary, rgba(255, 255, 255, 0.03))',
                  border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
                  borderRadius: 10,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
                  <Sparkles size={16} color="#10b981" />
                  <span>Bước 1: Thiết lập chủ đề & mở ChatGPT</span>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                    Chủ đề từ vựng (*)
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ví dụ: Môi trường & Khí hậu, IELTS Speaking, Giao tiếp công sở..."
                    value={aiTopic}
                    onChange={(e) => {
                      setAiTopic(e.target.value);
                      if (!setTitle.trim() || setTitle.startsWith('Từ vựng:')) {
                        setSetTitle(`Từ vựng: ${e.target.value} (${aiLevel})`);
                      }
                    }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                      Trình độ
                    </label>
                    <select
                      className="form-select"
                      value={aiLevel}
                      onChange={(e) => {
                        setAiLevel(e.target.value);
                        if (aiTopic.trim()) {
                          setSetTitle(`Từ vựng: ${aiTopic.trim()} (${e.target.value})`);
                        }
                      }}
                    >
                      <option value="A1">A1 (Cơ bản)</option>
                      <option value="A2">A2 (Sơ cấp)</option>
                      <option value="B1">B1 (Trung cấp)</option>
                      <option value="B2">B2 (Trung cao cấp)</option>
                      <option value="C1">C1 (Cao cấp)</option>
                      <option value="B1 - B2">B1 - B2 (Phổ biến)</option>
                      <option value="IELTS 6.0 - 7.0">IELTS 6.0 - 7.0</option>
                    </select>
                  </div>

                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                      Số lượng từ
                    </label>
                    <select
                      className="form-select"
                      value={aiCount}
                      onChange={(e) => setAiCount(Number(e.target.value))}
                    >
                      <option value={10}>10 từ</option>
                      <option value={15}>15 từ</option>
                      <option value={20}>20 từ (Khuyên dùng)</option>
                      <option value={30}>30 từ</option>
                      <option value={40}>40 từ</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleOpenAiChatGPT}
                  style={{
                    background: 'linear-gradient(135deg, #10b981, #059669)',
                    fontWeight: 700,
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  <Sparkles size={16} />
                  <span>🚀 Mở ChatGPT & Sao chép Prompt</span>
                  <ExternalLink size={14} style={{ opacity: 0.8 }} />
                </button>
              </div>

              {/* Step 2: Paste Area */}
              <div
                style={{
                  background: 'var(--bg-secondary, rgba(255, 255, 255, 0.03))',
                  border: aiHasOpened
                    ? '1.5px solid var(--accent-blue, #4255ff)'
                    : '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
                  borderRadius: 10,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <label className="form-label" style={{ margin: 0, fontWeight: 700, fontSize: 13 }}>
                    Bước 2: Dán bảng từ vựng từ ChatGPT ({previewCards.length} từ)
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handlePasteIntoRawText}
                    style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}
                  >
                    <Clipboard size={13} />
                    <span>Dán từ bộ nhớ tạm</span>
                  </button>
                </div>

                <textarea
                  className="form-textarea"
                  placeholder={`Dán kết quả từ ChatGPT vào đây...\nVí dụ định dạng bảng Markdown:\n| No. | Vocabulary | Vietnamese Meaning | Example Sentence |\n| 1 | conservation | bảo tồn thiên nhiên | Conservation of forests is essential. |`}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  style={{ minHeight: 140, fontFamily: 'monospace', fontSize: 12.5 }}
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                />

                {previewCards.length > 0 && (
                  <div
                    style={{
                      background: 'var(--bg-card, rgba(255, 255, 255, 0.02))',
                      border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
                      borderRadius: 8,
                      padding: 10,
                      maxHeight: 140,
                      overflowY: 'auto',
                    }}
                  >
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: '#10b981', marginBottom: 6 }}>
                      ✓ Đã nhận diện được {previewCards.length} từ vựng ({previewCards.slice(0, 3).map((c) => c.term).join(', ')}...)
                    </div>
                  </div>
                )}
              </div>

              {/* Auto IPA Option */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <input
                  type="checkbox"
                  id="chk-auto-ipa-ai"
                  checked={autoGenerateIpa}
                  onChange={(e) => setAutoGenerateIpa(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: 'var(--accent-blue)', cursor: 'pointer' }}
                />
                <label htmlFor="chk-auto-ipa-ai" style={{ fontSize: 13, color: 'var(--text-primary)', cursor: 'pointer', margin: 0 }}>
                  Tự động tạo phiên âm IPA chuẩn giọng bản xứ cho từ vựng
                </label>
              </div>
            </div>
          )}

          {/* TAB 1: Quizlet Text Export */}
          {activeTab === 'text' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Ký tự ngăn cách Từ và Nghĩa</label>
                  <select
                    className="form-input"
                    value={termSeparator}
                    onChange={(e) => setTermSeparator(e.target.value)}
                  >
                    <option value="\t">Tab (Mặc định khi Export Quizlet)</option>
                    <option value=",">Dấu phẩy (,)</option>
                    <option value="-">Dấu gạch ngang (-)</option>
                    <option value="auto">Tự động nhận diện</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Ký tự ngăn giữa các Thẻ</label>
                  <select
                    className="form-input"
                    value={cardSeparator}
                    onChange={(e) => setCardSeparator(e.target.value)}
                  >
                    <option value="\n">Xuống dòng (Mặc định)</option>
                    <option value=";">Dấu chấm phẩy (;)</option>
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">
                  Dán nội dung từ Quizlet / Bảng tính vào đây (Đã nhận diện: {previewCards.length} từ)
                </label>
                <textarea
                  className="form-textarea"
                  placeholder={`Ví dụ định dạng Quizlet hoặc Excel/Google Sheets (2 hoặc 3 cột):\nenvironmental education\tgiáo dục môi trường\tMany IELTS essays examine environmental education.\nclean air\tkhông khí sạch\nfossil fuel\tnhiên liệu hoá thạch\tBurning fossil fuels causes global warming.`}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  style={{ minHeight: 180 }}
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                />
                {previewData.errors.length > 0 && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '8px 12px',
                      background: 'rgba(239, 68, 68, 0.08)',
                      border: '1px solid rgba(239, 68, 68, 0.25)',
                      borderRadius: 6,
                      fontSize: 12,
                      color: 'var(--danger-color, #ef4444)',
                    }}
                  >
                    ⚠️ Có {previewData.errors.length} dòng không nhận diện được cột (bị bỏ qua).
                  </div>
                )}
                <span className="form-hint">
                  Mẹo: Hỗ trợ dán 2 cột (Từ - Nghĩa) hoặc 3 cột (Từ - Nghĩa - Câu ví dụ) copy trực tiếp từ Quizlet, Excel hoặc Google Sheets!
                </span>
              </div>

              {previewCards.length > 0 && (
                <div
                  style={{
                    marginTop: 12,
                    padding: 12,
                    background: 'var(--bg-tertiary, rgba(255, 255, 255, 0.04))',
                    borderRadius: 8,
                    border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--text-secondary, #939bb4)',
                      marginBottom: 8,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span>Xem trước ({Math.min(previewCards.length, 3)}/{previewCards.length} từ đầu tiên)</span>
                    <span style={{ color: 'var(--accent-blue, #4255ff)', fontSize: 12 }}>✓ Đã nhận diện cột</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {previewCards.slice(0, 3).map((c, idx) => (
                      <div
                        key={c.id || idx}
                        style={{
                          fontSize: 13,
                          padding: '6px 10px',
                          background: 'var(--bg-secondary, rgba(255, 255, 255, 0.03))',
                          borderRadius: 6,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 2,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ color: 'var(--text-primary)' }}>{c.term}</strong>
                          <span style={{ color: 'var(--text-secondary)' }}>: {c.definition}</span>
                        </div>
                        {c.example && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                            <span
                              style={{
                                fontSize: 11,
                                padding: '1px 6px',
                                borderRadius: 4,
                                background: 'rgba(66, 85, 255, 0.15)',
                                color: 'var(--accent-blue, #4255ff)',
                                fontWeight: 500,
                                flexShrink: 0,
                              }}
                            >
                              Ví dụ
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--text-secondary, #939bb4)', fontStyle: 'italic' }}>
                              "{c.example}"
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="form-group" style={{ marginTop: 14 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    id="chk-auto-ipa-text"
                    checked={autoGenerateIpa}
                    onChange={(e) => setAutoGenerateIpa(e.target.checked)}
                    style={{
                      width: 18,
                      height: 18,
                      accentColor: 'var(--accent-blue)',
                      cursor: 'pointer',
                      borderRadius: 4,
                    }}
                  />
                  <span style={{ fontSize: 14, color: 'var(--text-primary)', fontWeight: 500 }}>
                    Tự động tạo phiên âm IPA cho từ vựng (Khuyên dùng)
                  </span>
                </label>
                <span className="form-hint" style={{ marginTop: 4, marginLeft: 28, display: 'block' }}>
                  Nếu bỏ tick, học phần sẽ không tạo sẵn IPA. Bạn có thể bấm nút tạo IPA cho từng từ bất cứ lúc nào khi học.
                </span>
              </div>

              <div className="form-group" style={{ marginTop: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    id="chk-auto-examples-text"
                    checked={autoGenerateExamples}
                    onChange={(e) => setAutoGenerateExamples(e.target.checked)}
                    style={{
                      width: 18,
                      height: 18,
                      accentColor: 'var(--accent-blue)',
                      cursor: 'pointer',
                      borderRadius: 4,
                    }}
                  />
                  <span style={{ fontSize: 14, color: 'var(--text-primary)', fontWeight: 500 }}>
                    Tự động tạo câu ví dụ bằng AI theo nghĩa từ (CEFR B1)
                  </span>
                </label>
                <span className="form-hint" style={{ marginTop: 4, marginLeft: 28, display: 'block' }}>
                  AI sẽ tự động tạo câu ví dụ tiếng Anh và dịch tiếng Việt cho những từ chưa có ví dụ.
                </span>
              </div>
            </>
          )}


          {/* TAB 3: Scrape Quizlet URL */}
          {activeTab === 'scrape' && (
            <>
              {extStatus.available && (
                <div
                  style={{
                    background: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                    color: 'var(--text-primary)',
                    borderRadius: 10,
                    padding: '9px 12px',
                    fontSize: 12.5,
                    fontWeight: 600,
                    lineHeight: 1.45,
                  }}
                >
                  ✅ Extension QuizFast v{extStatus.version || '1.7.2'} đã sẵn sàng — Dán 1 hoặc nhiều link bên dưới để nhập qua tab nền tự đóng, hoặc mở thẳng trang <strong>quizlet.com</strong> bấm nút <strong>⚡ Nhập vào QuizFast</strong> ở góc dưới phải (nhanh 1 giây, 0% bị chặn bot).
                </div>
              )}

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label className="form-label" style={{ margin: 0 }}>
                    Đường dẫn (URL) bộ từ trên Quizlet
                  </label>
                  {detectedUrls.length > 1 && (
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: '#10b981',
                        background: 'rgba(16, 185, 129, 0.15)',
                        padding: '2px 8px',
                        borderRadius: 10,
                      }}
                    >
                      Nhận diện {detectedUrls.length} link Quizlet
                    </span>
                  )}
                </div>
                <textarea
                  className="form-input"
                  placeholder={`Dán 1 link hoặc nhiều link Quizlet (mỗi link 1 dòng):\nhttps://quizlet.com/vn/847570547/bt18-flash-cards/\nhttps://quizlet.com/vn/879123456/academic-vocab-flash-cards/`}
                  value={quizletUrl}
                  onChange={(e) => setQuizletUrl(e.target.value)}
                  rows={detectedUrls.length > 1 ? 4 : 2}
                  style={{
                    resize: 'vertical',
                    fontFamily: 'inherit',
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 500 }}>Thử nhanh với link mẫu:</span>
                  <button
                    type="button"
                    id="btn-sample-link-bt18"
                    onClick={() => {
                      setQuizletUrl('https://quizlet.com/vn/847570547/bt18-flash-cards/');
                      if (!setTitle) setSetTitle('BT18');
                    }}
                    style={{
                      background: 'rgba(66, 85, 255, 0.12)',
                      border: '1px solid rgba(66, 85, 255, 0.35)',
                      color: 'var(--accent-blue)',
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 14,
                      padding: '3px 10px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    BT18 (30 từ)
                  </button>
                  <button
                    type="button"
                    id="btn-sample-link-academic"
                    onClick={() => {
                      setQuizletUrl('https://quizlet.com/vn/879123456/academic-vocab-flash-cards/');
                      if (!setTitle) setSetTitle('Quizlet Essential Academic');
                    }}
                    style={{
                      background: 'rgba(66, 85, 255, 0.12)',
                      border: '1px solid rgba(66, 85, 255, 0.35)',
                      color: 'var(--accent-blue)',
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 14,
                      padding: '3px 10px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    Academic (6 từ)
                  </button>
                  <button
                    type="button"
                    id="btn-sample-link-ielts"
                    onClick={() => {
                      setQuizletUrl('https://quizlet.com/vn/100000001/ielts-core-vocab-flash-cards/');
                      if (!setTitle) setSetTitle('IELTS Core');
                    }}
                    style={{
                      background: 'rgba(66, 85, 255, 0.12)',
                      border: '1px solid rgba(66, 85, 255, 0.35)',
                      color: 'var(--accent-blue)',
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 14,
                      padding: '3px 10px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    IELTS Core (6 từ)
                  </button>
                </div>
                <span className="form-hint" style={{ marginTop: 6, display: 'block' }}>
                  Hệ thống tự động trích xuất từ vựng và tự động sinh phiên âm IPA chuẩn.
                </span>
              </div>

              {extStatus.checked && !extStatus.available && (
                <div
                  style={{
                    background: 'var(--bg-secondary, rgba(66, 85, 255, 0.05))',
                    border: '1px solid var(--border-color, rgba(66, 85, 255, 0.22))',
                    borderRadius: 12,
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setIsGuideExpanded((prev) => !prev)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      cursor: 'pointer',
                      textAlign: 'left',
                      color: 'var(--text-primary)',
                      fontWeight: 700,
                      fontSize: 13.5,
                    }}
                  >
                    <span>🧩 Hướng dẫn cài Extension nhập Quizlet 1 chạm (1 phút)</span>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                      {isGuideExpanded ? 'Thu gọn ▲' : 'Mở xem ▼'}
                    </span>
                  </button>

                  {isGuideExpanded && (
                    <ol
                      style={{
                        margin: 0,
                        paddingLeft: 18,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        fontSize: 12.5,
                        lineHeight: 1.55,
                        color: 'var(--text-primary)',
                      }}
                    >
                      <li>
                        <a
                          href="/extension/quizfast-extension.zip?v=1.7.3"
                          download
                          className="btn btn-primary btn-sm"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 12,
                            fontWeight: 700,
                            textDecoration: 'none',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          ⬇ Tải Extension (.zip)
                        </a>
                      </li>
                      <li>
                        <strong>Giải nén</strong> file <code>.zip</code> vừa tải ra một thư mục.
                      </li>
                      <li>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={handleCopyChromeExtensions}
                            style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                          >
                            {copiedExtUrl ? '✓ Đã copy!' : '📋 Copy chrome://extensions'}
                          </button>
                          <span style={{ color: 'var(--text-secondary)' }}>
                            Dán lên thanh địa chỉ Chrome/Edge → bật <strong>Developer mode (Chế độ nhà phát triển)</strong> góc phải trên → bấm <strong>Load unpacked (Tải tiện ích đã giải nén)</strong> → chọn thư mục vừa giải nén.
                          </span>
                        </div>
                      </li>
                      <li>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <span>
                            Bấm icon 🧩 <strong>QuizFast</strong> trên thanh Chrome → bấm <strong>Kết nối QuizFast</strong> → quay lại đây bấm
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={recheckExtension}
                            disabled={isRecheckingExt}
                            style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                          >
                            {isRecheckingExt ? 'Đang kiểm tra...' : '🔄 Kiểm tra lại'}
                          </button>
                        </div>
                        <div style={{ marginTop: 4, color: 'var(--text-secondary)', fontSize: 12 }}>
                          Mẹo nhanh nhất: sau khi cài xong, mở thẳng bộ từ trên <strong>quizlet.com</strong> → bấm nút <strong>Nhập vào QuizFast</strong> ở góc dưới phải.
                        </div>
                      </li>
                    </ol>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 8,
                      borderTop: '1px dashed var(--border-color, rgba(120, 130, 160, 0.25))',
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span>📱 Đang dùng điện thoại hoặc không muốn cài Extension?</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setActiveTab('text');
                        setErrorMsg('');
                      }}
                      style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
                    >
                      📋 Dùng cách Dán text (cho điện thoại)
                    </button>
                  </div>
                </div>
              )}

              <div className="form-group" style={{ marginTop: 14 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    id="chk-auto-ipa-scrape"
                    checked={autoGenerateIpa}
                    onChange={(e) => setAutoGenerateIpa(e.target.checked)}
                    style={{
                      width: 18,
                      height: 18,
                      accentColor: 'var(--accent-blue)',
                      cursor: 'pointer',
                      borderRadius: 4,
                    }}
                  />
                  <span style={{ fontSize: 14, color: 'var(--text-primary)', fontWeight: 500 }}>
                    Tự động tạo phiên âm IPA cho từ vựng (Khuyên dùng)
                  </span>
                </label>
                <span className="form-hint" style={{ marginTop: 4, marginLeft: 28, display: 'block' }}>
                  Nếu bỏ tick, học phần sẽ không tạo sẵn IPA. Bạn có thể bấm nút tạo IPA cho từng từ bất cứ lúc nào khi học.
                </span>
              </div>
            </>
          )}

          {/* TAB 4: Google Sheets Tracker */}
          {activeTab === 'sheet' && (
            <>
              <div
                style={{
                  background: 'rgba(66, 85, 255, 0.08)',
                  border: '1px solid rgba(66, 85, 255, 0.25)',
                  borderRadius: 10,
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  fontSize: 13,
                  lineHeight: 1.5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, color: '#6366f1' }}>
                  <FileSpreadsheet size={16} />
                  <span>Lưu ý về tính năng Quét Google Sheets</span>
                </div>
                <div style={{ color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div>
                    • <strong>Mục đích:</strong> Dùng để quét và nhập <strong>danh sách các link Quizlet</strong> được tổng hợp trong Google Sheets (thích hợp khi giáo viên/lớp học share file tổng hợp nhiều bài).
                  </div>
                  <div>
                    • <strong>Tên học phần sau khi nhập:</strong> Hệ thống sẽ <strong>tự động lấy theo tên gốc trên Quizlet</strong> (hoặc tiêu đề bài trong cột Sheet). Sau khi nhập xong bạn hoàn toàn có thể chỉnh sửa tên lại tùy ý.
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingTop: 4, borderTop: '1px dashed var(--border-color, rgba(120, 130, 160, 0.25))' }}>
                    <span>👉 <em>Nếu bạn có bảng từ vựng dạng bảng (Từ - Nghĩa - Ví dụ):</em></span>
                    <button
                      type="button"
                      onClick={() => { setActiveTab('text'); setErrorMsg(''); }}
                      style={{
                        background: 'var(--accent-blue, #4255ff)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: 6,
                        padding: '4px 10px',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Sang tab Dán danh sách từ
                    </button>
                  </div>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Đường dẫn (URL) Google Spreadsheet</label>
                <div className="sheet-scan-box">
                  <input
                    type="url"
                    className="form-input"
                    placeholder="https://docs.google.com/spreadsheets/d/12FclRpt7-Rrs0Ctvj3FxT0GQexwcwpy_ryUbuqciYTw/..."
                    value={sheetUrl}
                    onChange={(e) => setSheetUrl(e.target.value)}
                    disabled={isScanningSheet || sheetImportProgress.isImporting}
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleScanSheet}
                    disabled={isScanningSheet || !sheetUrl.trim() || sheetImportProgress.isImporting}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {isScanningSheet ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Đang quét...</span>
                      </>
                    ) : (
                      <span>Quét Sheet</span>
                    )}
                  </button>
                </div>
                <span className="form-hint">
                  Google Sheet cần bật chia sẻ "Bất kỳ ai có liên kết đều có thể xem". Hệ thống sẽ quét toàn bộ các tab và tìm các link học phần Quizlet.
                </span>
              </div>

              {sheetImportProgress.isImporting && (
                <div className="sheet-progress-container">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                    <span>Đang nhập ({sheetImportProgress.current}/{sheetImportProgress.total}): {sheetImportProgress.activeTitle}</span>
                    <span>{Math.round((sheetImportProgress.current / sheetImportProgress.total) * 100)}%</span>
                  </div>
                  <div className="sheet-progress-bar-bg">
                    <div
                      className="sheet-progress-bar-fill"
                      style={{ width: `${(sheetImportProgress.current / sheetImportProgress.total) * 100}%` }}
                    />
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Đang xử lý dữ liệu và tạo phiên âm IPA... Vui lòng không đóng cửa sổ.
                  </span>
                </div>
              )}

              {sheetData && (
                <div className="sheet-results-container">
                  <div className="sheet-results-header">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
                      <input
                        type="checkbox"
                        checked={sheetData.items.length > 0 && selectedSheetItemIds.size === sheetData.items.length}
                        onChange={handleToggleSelectAllSheetItems}
                        disabled={sheetImportProgress.isImporting}
                        style={{ width: 16, height: 16, accentColor: 'var(--accent-blue)', cursor: 'pointer' }}
                      />
                      <span>Chọn tất cả ({selectedSheetItemIds.size}/{sheetData.items.length} bài)</span>
                    </label>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {sheetData.sheetTitle} • {sheetData.tabsCount} tab đã quét
                        {sheetData.truncated ? ` • Chỉ hiện 200/${sheetData.totalItems} dòng đầu` : ''}
                      </span>
                  </div>

                  <div className="sheet-items-list">
                    {sheetData.items.map((item) => {
                      const isSelected = selectedSheetItemIds.has(item.id);
                      return (
                        <div
                          key={item.id}
                          className="sheet-item-row"
                          onClick={() => {
                            if (!sheetImportProgress.isImporting) {
                              handleToggleSelectSheetItem(item.id);
                            }
                          }}
                        >
                          <div className="sheet-item-left">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleSelectSheetItem(item.id)}
                              disabled={sheetImportProgress.isImporting}
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: 16, height: 16, accentColor: 'var(--accent-blue)', cursor: 'pointer' }}
                            />
                            <div className="sheet-item-info">
                              <span className="sheet-item-title">{item.title}</span>
                              <div className="sheet-item-badges">
                                {item.date && (
                                  <span className="sheet-item-badge date">{item.date}</span>
                                )}
                                {item.tabName && (
                                  <span className="sheet-item-badge">{item.tabName}</span>
                                )}
                              </div>
                            </div>
                          </div>
                          <a
                            href={item.quizletUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title="Mở trên Quizlet"
                            style={{ color: 'var(--text-secondary)', padding: 4, display: 'flex' }}
                          >
                            <ExternalLink size={15} />
                          </a>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="form-group" style={{ marginTop: 14 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    id="chk-auto-ipa-sheet"
                    checked={autoGenerateIpa}
                    onChange={(e) => setAutoGenerateIpa(e.target.checked)}
                    disabled={sheetImportProgress.isImporting}
                    style={{
                      width: 18,
                      height: 18,
                      accentColor: 'var(--accent-blue)',
                      cursor: 'pointer',
                      borderRadius: 4,
                    }}
                  />
                  <span style={{ fontSize: 14, color: 'var(--text-primary)', fontWeight: 500 }}>
                    Tự động tạo phiên âm IPA cho từ vựng (Khuyên dùng)
                  </span>
                </label>
                <span className="form-hint" style={{ marginTop: 4, marginLeft: 28, display: 'block' }}>
                  Hệ thống sẽ tự động bổ sung IPA chuẩn cho các từ trong các bài học được nhập.
                </span>
              </div>
            </>
          )}
            </>
          )}
        </div>

        {!showTheater && (
          <div className="modal-footer">
            <button className="btn btn-ghost" onClick={onClose} disabled={isLoading || sheetImportProgress.isImporting}>
              Hủy
            </button>

          {(activeTab === 'text' || activeTab === 'ai') && (
            <button
              className="btn btn-primary"
              onClick={handleImportText}
              disabled={isLoading || previewCards.length === 0}
            >
              {isLoading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Đang tạo học phần...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={18} />
                  <span>Tạo học phần ({previewCards.length} từ)</span>
                </>
              )}
            </button>
          )}


          {activeTab === 'scrape' && (
            <button
              className="btn btn-primary"
              onClick={handleScrapeQuizlet}
              disabled={isLoading || !quizletUrl.trim()}
            >
              {isLoading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Đang quét Quizlet...</span>
                </>
              ) : detectedUrls.length > 1 ? (
                <>
                  <Rocket size={18} />
                  <span>Nhập hàng loạt {detectedUrls.length} bộ từ Quizlet</span>
                </>
              ) : (
                <>
                  <Link2 size={18} />
                  <span>Quét và nhập học phần</span>
                </>
              )}
            </button>
          )}

          {activeTab === 'sheet' && (
            <button
              className="btn btn-primary"
              onClick={handleBatchImportSheet}
              disabled={isLoading || !sheetData || selectedSheetItemIds.size === 0}
            >
              <Rocket size={18} />
              <span>Nhập hàng loạt {selectedSheetItemIds.size} học phần đã chọn</span>
            </button>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

