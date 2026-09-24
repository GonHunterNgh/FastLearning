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
  Folder,
  Brain,
  BookOpen,
  Lightbulb,
  Ban,
} from 'lucide-react';
import {
  scrapeQuizlet,
  enrichWords,
  fetchBatchPhonetics,
  parseGoogleSheet,
} from '../services/api';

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
    icon: '⚡',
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
  activeFolderId = null,
}) {
  const [activeTab, setActiveTab] = useState('scrape'); // 'scrape' | 'text' | 'ai' | 'sheet'
  const [setTitle, setSetTitle] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || '');

  React.useEffect(() => {
    if (isOpen) {
      setSelectedFolderId(activeFolderId || '');
    }
  }, [isOpen, activeFolderId]);
  const [setDescription, setSetDescription] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [autoGenerateIpa, setAutoGenerateIpa] = useState(true);

  // Tab 1: Scrape Quizlet
  const [quizletUrl, setQuizletUrl] = useState('');

  // Tab 2: Quizlet Text Export
  const [rawText, setRawText] = useState('');
  const [termSeparator, setTermSeparator] = useState('\t'); // Tab by default
  const [cardSeparator, setCardSeparator] = useState('\n'); // Newline by default

  // Tab 3: AI Enrich
  const [aiWordsText, setAiWordsText] = useState('');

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

  // Clean up timers on unmount or modal close
  useEffect(() => {
    return () => {
      if (progressTimerRef.current) clearInterval(progressTimerRef.current);
      if (tipTimerRef.current) clearInterval(tipTimerRef.current);
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, []);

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


  if (!isOpen) return null;

  // Helper to parse Quizlet text export
  const parseQuizletExportText = (text, termSep, cardSep) => {
    if (!text.trim()) return [];
    const lines = cardSep === '\n' ? text.split(/\r?\n/) : text.split(cardSep);
    const parsedCards = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      let parts = [];
      if (termSep === '\t') {
        parts = line.split('\t');
      } else if (termSep === ',') {
        parts = line.split(',');
      } else if (termSep === '-') {
        parts = line.split(/\s+-\s+/);
      } else {
        // Auto: try tab first, then comma, then dash
        if (line.includes('\t')) parts = line.split('\t');
        else if (line.includes(' - ')) parts = line.split(' - ');
        else if (line.includes(',')) parts = line.split(',');
      }

      if (parts.length >= 2) {
        const term = parts[0].trim();
        const definition = parts.slice(1).join(' ').trim();
        if (term && definition) {
          parsedCards.push({
            id: 'c-' + Date.now() + '-' + i,
            term,
            definition,
            ipa: '',
            example: '',
            example_vi: '',
            isStarred: false,
          });
        }
      }
    }

    return parsedCards;
  };

  // Tab 1 Scrape Action
  const handleScrapeQuizlet = async () => {
    if (!quizletUrl.trim()) {
      setErrorMsg('Vui lòng nhập link học phần Quizlet.');
      return;
    }

    const scrapeStartTime = Date.now();
    startImportProgressAnimation('📚 Đang kết nối và lấy từ vựng từ Quizlet...');
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const data = await scrapeQuizlet(quizletUrl.trim(), abortControllerRef.current?.signal);
      if (!data.terms || data.terms.length === 0) {
        throw new Error('Không tìm thấy từ vựng nào.');
      }

      let cards = data.terms.map((t, idx) => ({
        id: 'c-' + Date.now() + '-' + idx,
        term: t.term,
        definition: t.definition,
        ipa: autoGenerateIpa ? (t.ipa || '') : '',
        example: '',
        example_vi: '',
        isStarred: false,
      }));

      // If autoGenerateIpa is enabled and some terms lack IPA, fetch batch phonetics
      if (autoGenerateIpa) {
        const missingTerms = cards.filter((c) => !c.ipa).map((c) => c.term);
        if (missingTerms.length > 0) {
          setImportStatusText('🎙️ Đang gắn phiên âm IPA chuẩn giọng bản xứ...');
          const phoneticsMap = await fetchBatchPhonetics(missingTerms, abortControllerRef.current?.signal);
          cards = cards.map((c) => ({
            ...c,
            ipa: c.ipa || phoneticsMap[c.term] || '',
          }));
        }
      }

      // Ensure smooth theater visibility of at least 1.8s
      const elapsed = Date.now() - scrapeStartTime;
      if (elapsed < 1800) {
        await new Promise((resolve) => setTimeout(resolve, 1800 - elapsed));
      }

      finishImportProgressAnimation();

      const finalTitle = setTitle.trim() || data.title || 'Bộ từ Quizlet mới';
      const qidMatch = quizletUrl.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)/);
      const quizletId = qidMatch ? qidMatch[1] : '';
      const baseDesc = setDescription.trim();
      const quizletDesc = baseDesc ? `${baseDesc} [quizlet:${quizletId}]` : (quizletId ? `[quizlet:${quizletId}]` : '');

      setTimeout(() => {
        onImportSet(
          {
            id: 'set-' + Date.now(),
            quizlet_id: quizletId,
            title: finalTitle,
            description: quizletDesc,
            createdAt: new Date().toISOString(),
            cards,
          },
          selectedFolderId || null
        );
        onClose();
        setIsLoading(false);
      }, 500);
    } catch (err) {
      if (err.name === 'AbortError') {
        setErrorMsg('Đã dừng cào dữ liệu Quizlet.');
      } else {
        console.error('Scrape error:', err);
        setErrorMsg(err.message || 'Lỗi khi tải dữ liệu từ Quizlet.');
      }
      setIsLoading(false);
    } finally {
      if (progressTimerRef.current) clearInterval(progressTimerRef.current);
      if (tipTimerRef.current) clearInterval(tipTimerRef.current);
    }
  };

  // Tab 2 Text Export Action
  const handleImportText = async () => {
    setErrorMsg('');
    const parsed = parseQuizletExportText(rawText, termSeparator, cardSeparator);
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

  // Tab 3 AI Enrich Action
  const handleAiEnrich = async () => {
    const rawWords = aiWordsText
      .split(/[\n,]+/)
      .map((w) => w.trim())
      .filter(Boolean);

    if (rawWords.length === 0) {
      setErrorMsg('Vui lòng nhập ít nhất 1 từ tiếng Anh.');
      return;
    }

    startImportProgressAnimation('🤖 Trợ lý AI đang phân tích từ vựng và tự động tạo câu ví dụ...');
    setErrorMsg('');

    try {
      const enrichedCards = await enrichWords(rawWords);
      if (!enrichedCards || enrichedCards.length === 0) {
        throw new Error('AI không trả về kết quả hợp lệ.');
      }

      const cards = enrichedCards.map((c, idx) => ({
        id: 'c-' + Date.now() + '-' + idx,
        term: c.term,
        ipa: c.ipa || '',
        definition: c.definition || '',
        example: c.example || '',
        example_vi: c.example_vi || '',
        isStarred: false,
      }));

      finishImportProgressAnimation();

      const finalTitle = setTitle.trim() || `Từ vựng sinh bởi AI (${cards.length} từ)`;
      setTimeout(() => {
        onImportSet(
          {
            id: 'set-' + Date.now(),
            title: finalTitle,
            description: setDescription.trim() || `Phân tích và dịch nghĩa tự động bởi Trợ lý AI`,
            createdAt: new Date().toISOString(),
            cards,
          },
          selectedFolderId || null
        );
        onClose();
      }, 500);
    } catch (err) {
      console.error('AI enrich error:', err);
      setErrorMsg(err.message || 'Lỗi khi kết nối Trợ lý AI.');
    } finally {
      if (progressTimerRef.current) clearInterval(progressTimerRef.current);
      if (tipTimerRef.current) clearInterval(tipTimerRef.current);
      setIsLoading(false);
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
    if (!sheetData || !sheetData.items) return;
    const itemsToImport = sheetData.items.filter((it) => selectedSheetItemIds.has(it.id));
    if (itemsToImport.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất 1 học phần để nhập.');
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
          const scraped = await scrapeQuizlet(item.quizletUrl);
          if (scraped && scraped.terms && scraped.terms.length > 0) {
            let cards = scraped.terms.map((t, cIdx) => ({
              id: 'c-' + Date.now() + '-' + i + '-' + cIdx,
              term: t.term,
              definition: t.definition,
              ipa: autoGenerateIpa ? (t.ipa || '') : '',
              example: '',
              example_vi: '',
              isStarred: false,
            }));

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

  const previewCards = parseQuizletExportText(rawText, termSeparator, cardSeparator);


  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Thêm học phần từ vựng mới</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        {/* 4 Tabs */}
        <div className="modal-tabs">
          <button
            className={`modal-tab-btn ${activeTab === 'scrape' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('scrape');
              setErrorMsg('');
            }}
          >
            <Link2 size={16} />
            <span>Gắn link Quizlet</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'text' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('text');
              setErrorMsg('');
            }}
          >
            <FileText size={16} />
            <span>Dán text Quizlet</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'ai' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('ai');
              setErrorMsg('');
            }}
          >
            <Sparkles size={16} />
            <span>✨ Tự sinh bằng AI</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'sheet' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('sheet');
              setErrorMsg('');
            }}
          >
            <FileSpreadsheet size={16} />
            <span>Google Sheets</span>
          </button>
        </div>


        <div className="modal-body">
          {isLoading ? (
            <div className="import-theater-container">
              {/* Mascot / Avatar with Glowing Pulse Rings */}
              <div className="import-theater-mascot-box">
                <div className="import-theater-pulse-ring"></div>
                <div className="import-theater-pulse-ring delay-1"></div>
                <div className="import-theater-avatar">
                  <Sparkles size={36} className="import-theater-icon animate-bounce-subtle" />
                </div>
              </div>

              {/* Header Title & Learner-Friendly Status */}
              <h3 className="import-theater-title">Đang chuẩn bị bộ thẻ học cho bạn</h3>
              <div className="import-theater-status-box">
                <span className="import-theater-status-dot"></span>
                <p className="import-theater-status-text">{importStatusText}</p>
              </div>

              {/* Progress Card with Percentage & Animated Bar */}
              <div className="import-theater-progress-card">
                <div className="import-theater-progress-header">
                  <span className="import-theater-progress-label">Tiến trình nạp bài</span>
                  <span className="import-theater-percent-badge">{importPercent}%</span>
                </div>
                <div className="import-theater-bar-bg">
                  <div
                    className="import-theater-bar-fill"
                    style={{ width: `${importPercent}%` }}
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

              {/* Cancel Button */}
              <div className="import-theater-actions">
                <button
                  type="button"
                  className="btn btn-secondary import-theater-cancel-btn"
                  onClick={stopImportProgress}
                  title="Dừng thao tác nếu không muốn tiếp tục chờ"
                >
                  <Ban size={15} />
                  <span>Hủy thao tác</span>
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
                    alignItems: 'flex-start',
                    gap: '10px',
                  }}
                >
                  <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>{errorMsg}</div>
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
                  placeholder="Ví dụ: 3000 Từ vựng Oxford thông dụng"
                  value={setTitle}
                  onChange={(e) => setSetTitle(e.target.value)}
                />
              </div>
            )}

            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label import-meta-label">
                <Folder size={15} style={{ color: '#4255ff', flexShrink: 0 }} />
                <span>Thư mục lưu trữ</span>
              </label>
              <select
                className="form-input"
                value={selectedFolderId}
                onChange={(e) => setSelectedFolderId(e.target.value)}
                style={{ cursor: 'pointer' }}
              >
                <option value="">Không chọn thư mục (Tất cả)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    📁 {f.name} ({f.setIds ? f.setIds.length : 0} học phần)
                  </option>
                ))}
              </select>
            </div>
          </div>


          {/* TAB 1: Quizlet Text Export */}
          {activeTab === 'text' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Ký tự ngăn cách Từ và Định nghĩa</label>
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
                  Dán nội dung từ Quizlet vào đây (Đã nhận diện: {previewCards.length} từ)
                </label>
                <textarea
                  className="form-textarea"
                  placeholder={`Ví dụ định dạng Quizlet:\nserendipity\tsự may mắn tình cờ\nubiquitous\tphổ biến khắp nơi\nephemeral\tphù du, ngắn ngủi`}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  style={{ minHeight: 180 }}
                />
                <span className="form-hint">
                  Mẹo: Trên Quizlet, bấm nút "..." bên cạnh học phần → Chọn "Xuất/Export" → Chọn "Sao chép văn bản" → Dán vào đây!
                </span>
              </div>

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
            </>
          )}

          {/* TAB 2: AI OpenCode Zen Auto-Enrich */}
          {activeTab === 'ai' && (
            <div className="form-group">
              <label className="form-label">
                Nhập danh sách từ tiếng Anh thô (mỗi dòng 1 từ hoặc cách nhau bằng dấu phẩy)
              </label>
              <textarea
                className="form-textarea"
                placeholder={`Ví dụ:\nconspicuous\nquintessential\nparadigm\nserendipity`}
                value={aiWordsText}
                onChange={(e) => setAiWordsText(e.target.value)}
                style={{ minHeight: 180 }}
              />
              <span className="form-hint" style={{ display: 'block', marginTop: 8 }}>
                Trợ lý AI sẽ tự động phân tích và tạo: Phiên âm quốc tế IPA chuẩn, định nghĩa tiếng Việt dễ hiểu, và câu ví dụ song ngữ.
                <span style={{ display: 'block', marginTop: 4, color: '#7282ff' }}>
                  💡 Mã kết nối AI miễn phí 100%: Lấy tại{' '}
                  <a
                    href="https://console.groq.com/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: '#ffcd1f', textDecoration: 'underline', fontWeight: 600 }}
                  >
                    console.groq.com/keys
                  </a>{' '}
                  {onOpenSettings ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettings();
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#ffcd1f',
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontSize: 12,
                        textDecoration: 'underline',
                        padding: 0,
                        marginLeft: 4,
                      }}
                    >
                      hoặc mở Cài đặt
                    </button>
                  ) : (
                    'hoặc mở Cài đặt để dán khóa.'
                  )}
                </span>
              </span>
            </div>
          )}

          {/* TAB 3: Scrape Quizlet URL */}
          {activeTab === 'scrape' && (
            <>
              <div className="form-group">
                <label className="form-label">Đường dẫn (URL) bộ từ trên Quizlet</label>
                <input
                  type="url"
                  className="form-input"
                  placeholder="https://quizlet.com/vn/123456789/ten-hoc-phan-flash-cards/"
                  value={quizletUrl}
                  onChange={(e) => setQuizletUrl(e.target.value)}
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
                    ⚡ BT18 (30 từ)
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
                    ⚡ Academic (6 từ)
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
                    ⚡ IELTS Core (6 từ)
                  </button>
                </div>
                <span className="form-hint" style={{ marginTop: 6, display: 'block' }}>
                  Hệ thống tự động vượt kiểm tra bot/captcha để lấy toàn bộ từ vựng và tự động sinh phiên âm IPA chuẩn.
                </span>
              </div>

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

        {!isLoading && (
          <div className="modal-footer">
            <button className="btn btn-ghost" onClick={onClose} disabled={isLoading || sheetImportProgress.isImporting}>
              Hủy
            </button>

          {activeTab === 'text' && (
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

          {activeTab === 'ai' && (
            <button
              className="btn btn-primary"
              onClick={handleAiEnrich}
              disabled={isLoading || !aiWordsText.trim()}
            >
              {isLoading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Đang phân tích từ bằng AI...</span>
                </>
              ) : (
                <>
                  <Sparkles size={18} />
                  <span>✨ Tự động tạo thẻ bằng AI</span>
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
              disabled={isLoading || !sheetData || selectedSheetItemIds.size === 0 || sheetImportProgress.isImporting}
            >
              {sheetImportProgress.isImporting ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Đang nhập ({sheetImportProgress.current}/{sheetImportProgress.total})...</span>
                </>
              ) : (
                <>
                  <FileSpreadsheet size={18} />
                  <span>Nhập {selectedSheetItemIds.size} học phần đã chọn</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

