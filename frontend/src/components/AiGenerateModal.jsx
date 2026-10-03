import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Sparkles,
  Loader2,
  Folder,
  AlertCircle,
  CheckCircle2,
  Key,
} from 'lucide-react';
import { enrichWords } from '../services/api';
import { useModalGuards } from '../hooks/useModalGuards';

const AI_LOADING_TIPS = [
  '🤖 Trợ lý AI đang phân tích ngữ cảnh và chọn lọc nghĩa tự nhiên nhất...',
  '✨ Đang tìm cách đọc chuẩn cho từng từ vựng...',
  '💡 Đang tạo câu ví dụ song ngữ Anh - Việt sinh động giúp nhớ lâu...',
  '🚀 Đang chuẩn bị các thẻ để bạn sẵn sàng ôn tập...',
];

export default function AiGenerateModal({
  isOpen,
  onClose,
  onImportSet,
  folders = [],
  activeFolderId = null,
  onOpenSettings,
}) {
  const [title, setTitle] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || '');
  const [aiWordsText, setAiWordsText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [progressTipIndex, setProgressTipIndex] = useState(0);

  const tipTimerRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedFolderId(activeFolderId || '');
      setTitle('');
      setAiWordsText('');
      setErrorMsg('');
      setIsLoading(false);
    }
  }, [isOpen, activeFolderId]);

  useEffect(() => {
    if (isLoading) {
      tipTimerRef.current = setInterval(() => {
        setProgressTipIndex((prev) => (prev + 1) % AI_LOADING_TIPS.length);
      }, 3000);
    } else {
      if (tipTimerRef.current) clearInterval(tipTimerRef.current);
    }
    return () => {
      if (tipTimerRef.current) clearInterval(tipTimerRef.current);
    };
  }, [isLoading]);

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  const handleGenerate = async () => {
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
        throw new Error('AI không trả về kết quả hợp lệ. Vui lòng kiểm tra lại danh sách từ hoặc API Key.');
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

      const finalTitle = title.trim() || `Từ vựng sinh bởi AI (${cards.length} từ)`;
      
      onImportSet(
        {
          id: 'set-' + Date.now(),
          title: finalTitle,
          description: `Phân tích và dịch nghĩa tự động bởi Trợ lý AI`,
          createdAt: new Date().toISOString(),
          cards,
        },
        selectedFolderId || null
      );
      onClose();
    } catch (err) {
      console.error('AI enrich error:', err);
      setErrorMsg(err.message || 'Lỗi khi kết nối Trợ lý AI. Vui lòng kiểm tra API key trong Cài đặt.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog ai-generate-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: 'linear-gradient(135deg, rgba(66, 85, 255, 0.25), rgba(168, 85, 247, 0.25))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid rgba(168, 85, 247, 0.4)',
              }}
            >
              <Sparkles size={20} color="#a855f7" />
            </div>
            <div>
              <h2 className="modal-title" style={{ margin: 0, fontSize: 18, color: 'var(--text-primary)' }}>
                Tự động tạo học phần bằng AI
              </h2>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                Dán danh sách từ để AI tự tìm cách đọc, nghĩa và câu ví dụ
              </p>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body" style={{ padding: '20px 24px' }}>
          {isLoading ? (
            <div className="import-theater-container" style={{ padding: '30px 10px', textAlign: 'center' }}>
              <div className="import-theater-mascot-box">
                <div className="import-theater-pulse-ring"></div>
                <div className="import-theater-pulse-ring delay-1"></div>
                <div className="import-theater-avatar" style={{ background: 'linear-gradient(135deg, #4255ff, #a855f7)' }}>
                  <Sparkles size={34} className="import-theater-icon animate-bounce-subtle" color="#ffffff" />
                </div>
              </div>

              <h3 className="import-theater-title" style={{ marginTop: 16, fontSize: 18, color: 'var(--text-primary)' }}>
                Trợ lý AI đang tạo bộ thẻ từ vựng cho bạn
              </h3>
              <div className="import-theater-status-box" style={{ marginTop: 8 }}>
                <span className="import-theater-status-dot" style={{ background: '#a855f7' }}></span>
                <p className="import-theater-status-text" style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
                  {AI_LOADING_TIPS[progressTipIndex]}
                </p>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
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

              {/* Row 1: Title & Target Folder */}
              <div className="import-meta-grid" style={{ marginBottom: 0 }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label import-meta-label">
                    <span>Tên học phần (*)</span>
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ví dụ: 30 Từ vựng IELTS chủ đề Environment"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    autoFocus
                  />
                </div>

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
                    <option value="">Toàn bộ (Mặc định)</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        📁 {f.name} ({f.setIds ? f.setIds.length : 0} học phần)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Textarea for words */}
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">
                  <span>Dán danh sách từ tiếng Anh</span>
                  <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-secondary)', marginLeft: 6 }}>
                    (mỗi dòng 1 từ hoặc cách nhau bằng dấu phẩy)
                  </span>
                </label>
                <textarea
                  className="form-textarea"
                  placeholder={`Ví dụ:\nconspicuous\nquintessential\nparadigm\nserendipity\nresilience`}
                  value={aiWordsText}
                  onChange={(e) => setAiWordsText(e.target.value)}
                  style={{ minHeight: 180, fontFamily: 'monospace', fontSize: 14 }}
                />
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: 8,
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    flexWrap: 'wrap',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Key size={13} color="#eab308" />
                    <span>Mã Groq AI miễn phí 100%:</span>
                    <a
                      href="https://console.groq.com/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#ffcd1f', textDecoration: 'underline', fontWeight: 600 }}
                    >
                      console.groq.com/keys
                    </a>
                  </div>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettings();
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--accent-blue)',
                        cursor: 'pointer',
                        fontSize: 12,
                        textDecoration: 'underline',
                        padding: 0,
                        fontWeight: 600,
                      }}
                    >
                      Mở Cài đặt API Key
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer" style={{ padding: '16px 24px', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isLoading}>
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGenerate}
            disabled={isLoading || !aiWordsText.trim()}
            style={{
              background: 'linear-gradient(135deg, #4255ff, #8b5cf6)',
              border: 'none',
              boxShadow: '0 4px 14px rgba(139, 92, 246, 0.4)',
            }}
          >
            {isLoading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Đang phân tích từ bằng AI...</span>
              </>
            ) : (
              <>
                <Sparkles size={16} />
                <span>Tự động tạo thẻ bằng AI</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
