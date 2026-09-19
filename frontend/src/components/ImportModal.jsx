import React, { useState } from 'react';
import { X, Link2, FileText, Sparkles, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { scrapeQuizlet, enrichWords, fetchBatchPhonetics } from '../services/api';

export default function ImportModal({ isOpen, onClose, onImportSet }) {
  const [activeTab, setActiveTab] = useState('text'); // 'scrape' | 'text' | 'ai'
  const [setTitle, setSetTitle] = useState('');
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

    setIsLoading(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const data = await scrapeQuizlet(quizletUrl.trim());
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
          const phoneticsMap = await fetchBatchPhonetics(missingTerms);
          cards = cards.map((c) => ({
            ...c,
            ipa: c.ipa || phoneticsMap[c.term] || '',
          }));
        }
      }

      const finalTitle = setTitle.trim() || data.title || 'Bộ từ Quizlet mới';
      onImportSet({
        id: 'set-' + Date.now(),
        title: finalTitle,
        description: `Nhập từ link Quizlet (${cards.length} từ)`,
        createdAt: new Date().toISOString(),
        cards,
      });

      onClose();
    } catch (err) {
      console.error('Scrape error:', err);
      setErrorMsg(err.message || 'Lỗi khi cào dữ liệu từ Quizlet.');
    } finally {
      setIsLoading(false);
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
      onImportSet({
        id: 'set-' + Date.now(),
        title: finalTitle,
        description: setDescription.trim() || `Nhập từ văn bản Quizlet (${cards.length} từ)`,
        createdAt: new Date().toISOString(),
        cards,
      });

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

    setIsLoading(true);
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

      const finalTitle = setTitle.trim() || `Từ vựng sinh bởi AI (${cards.length} từ)`;
      onImportSet({
        id: 'set-' + Date.now(),
        title: finalTitle,
        description: setDescription.trim() || `Phân tích và dịch nghĩa bởi OpenCode Zen`,
        createdAt: new Date().toISOString(),
        cards,
      });

      onClose();
    } catch (err) {
      console.error('AI enrich error:', err);
      setErrorMsg(err.message || 'Lỗi khi gọi AI OpenCode Zen.');
    } finally {
      setIsLoading(false);
    }
  };

  const previewCards = parseQuizletExportText(rawText, termSeparator, cardSeparator);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Thêm học phần từ vựng mới</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* 3 Tabs */}
        <div className="modal-tabs">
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
            <span>AI OpenCode Zen</span>
          </button>

          <button
            className={`modal-tab-btn ${activeTab === 'scrape' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('scrape');
              setErrorMsg('');
            }}
          >
            <Link2 size={16} />
            <span>Cào link Quizlet</span>
          </button>
        </div>

        <div className="modal-body">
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

          {/* Common Set Metadata */}
          <div className="form-group">
            <label className="form-label">Tên học phần (*)</label>
            <input
              type="text"
              className="form-input"
              placeholder="Ví dụ: 3000 Từ vựng Oxford thông dụng"
              value={setTitle}
              onChange={(e) => setSetTitle(e.target.value)}
            />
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
                  <span style={{ fontSize: 14, color: '#ffffff', fontWeight: 500 }}>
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
              <span className="form-hint">
                AI OpenCode Zen sẽ tự động phân tích và tạo: Phiên âm quốc tế IPA chuẩn, định nghĩa tiếng Việt dễ hiểu, và câu ví dụ song ngữ.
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
                <span className="form-hint">
                  Lưu ý: Học phần phải ở chế độ công khai (Public). Nếu Quizlet yêu cầu Captcha Cloudflare, vui lòng sử dụng tab "Dán text Quizlet".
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
                  <span style={{ fontSize: 14, color: '#ffffff', fontWeight: 500 }}>
                    Tự động tạo phiên âm IPA cho từ vựng (Khuyên dùng)
                  </span>
                </label>
                <span className="form-hint" style={{ marginTop: 4, marginLeft: 28, display: 'block' }}>
                  Nếu bỏ tick, học phần sẽ không tạo sẵn IPA. Bạn có thể bấm nút tạo IPA cho từng từ bất cứ lúc nào khi học.
                </span>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose} disabled={isLoading}>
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
                  <span>Sinh thẻ bằng OpenCode Zen</span>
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
        </div>
      </div>
    </div>
  );
}
