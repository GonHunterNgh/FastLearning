import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  X,
  Sparkles,
  ExternalLink,
  Clipboard,
  ClipboardCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Folder,
  BookOpen,
  ArrowRight,
  Layers,
  RotateCcw,
} from 'lucide-react';
import { fetchBatchPhonetics } from '../services/api';
import { parseImportText } from '../services/importParser';
import { useModalGuards } from '../hooks/useModalGuards';
import { toast } from '../services/toast';

const LEVEL_PRESETS = [
  'A1',
  'A2',
  'B1',
  'B2',
  'C1',
  'B1 - B2',
  'IELTS 6.0 - 7.0',
];

const COUNT_PRESETS = [10, 15, 20, 30, 40];

const TOPIC_PRESETS = [
  'Environment & Climate',
  'Technology & AI',
  'Business & Career',
  'Travel & Tourism',
  'Education & School',
  'Health & Lifestyle',
];

import { buildChatGPTVocabPrompt } from '../services/chatgptPromptBuilder';

export default function CreateVocabModal({
  isOpen,
  onClose,
  onSaveSet,
  folders = [],
  activeFolderId = null,
  onCreateFolder,
}) {
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState('B1 - B2');
  const [count, setCount] = useState(20);
  const [customTitle, setCustomTitle] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || folders[0]?.id || '');
  const [newFolderName, setNewFolderName] = useState('');

  // Step 2 Paste Area
  const [pastedText, setPastedText] = useState('');
  const [autoGenerateIpa, setAutoGenerateIpa] = useState(true);
  const [hasOpenedGpt, setHasOpenedGpt] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const pasteInputRef = useRef(null);

  // Sync folder selection when opened
  useEffect(() => {
    if (isOpen) {
      setSelectedFolderId(activeFolderId || folders[0]?.id || '');
      setErrorMsg('');
    }
  }, [isOpen, activeFolderId, folders]);

  useModalGuards(isOpen, onClose);

  // Auto-generate set title when topic or level changes if user hasn't explicitly customized
  const effectiveTitle = useMemo(() => {
    if (customTitle.trim()) return customTitle.trim();
    if (topic.trim()) return `Từ vựng: ${topic.trim()} (${level})`;
    return '';
  }, [customTitle, topic, level]);

  // Realtime parse cards from pasted text
  const previewCards = useMemo(() => {
    if (!pastedText.trim()) return [];
    return parseImportText(pastedText, 'auto', '\n');
  }, [pastedText]);

  if (!isOpen) return null;

  const handleQuickCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || typeof onCreateFolder !== 'function') return;
    const res = onCreateFolder(trimmed);
    if (res && res.id) setSelectedFolderId(res.id);
    setNewFolderName('');
  };

  const handleOpenChatGPT = async () => {
    const targetTopic = topic.trim();
    if (!targetTopic) {
      setErrorMsg('Vui lòng nhập chủ đề từ vựng bạn muốn tạo.');
      return;
    }

    setErrorMsg('');
    const fullPrompt = buildChatGPTVocabPrompt(targetTopic, level, count);

    // 1. Sao chép prompt vào Clipboard
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(fullPrompt);
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), 3000);
      }
    } catch (err) {
      console.warn('Clipboard write error:', err);
    }

    // 2. Chuyển hướng sang ChatGPT kèm prompt
    const encodedPrompt = encodeURIComponent(fullPrompt);
    const chatGPTUrl = `https://chatgpt.com/?q=${encodedPrompt}`;
    window.open(chatGPTUrl, '_blank');

    setHasOpenedGpt(true);
    toast('Đã sao chép prompt và mở ChatGPT! Sau khi tạo xong, hãy copy bảng kết quả và dán vào ô bên dưới.', { type: 'success' });

    // Focus vào ô dán kết quả
    setTimeout(() => {
      if (pasteInputRef.current) {
        pasteInputRef.current.focus();
      }
    }, 400);
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setPastedText(text);
          toast('Đã dán dữ liệu từ bộ nhớ tạm thành công!', { type: 'success' });
          return;
        }
      }
      toast('Bộ nhớ tạm đang trống hoặc chưa cấp quyền. Vui lòng bấm giữ hoặc Ctrl+V để dán.', { type: 'info' });
    } catch (err) {
      toast('Trình duyệt chưa cho phép truy cập clipboard tự động. Vui lòng ấn giữ vào ô text để dán.', { type: 'info' });
    }
  };

  const handleSaveSet = async () => {
    if (!selectedFolderId) {
      setErrorMsg('Vui lòng chọn hoặc tạo một thư mục lưu trữ cho học phần.');
      return;
    }

    if (previewCards.length === 0) {
      setErrorMsg('Chưa có từ vựng nào được nhận diện. Vui lòng dán bảng kết quả từ ChatGPT vào ô text.');
      return;
    }

    const finalTitle = effectiveTitle || `Từ vựng chủ đề: ${topic || 'Mới'} (${previewCards.length} từ)`;

    setIsLoading(true);
    setErrorMsg('');

    try {
      let cards = previewCards;
      if (autoGenerateIpa) {
        const terms = previewCards.map((c) => c.term);
        const phoneticsMap = await fetchBatchPhonetics(terms);
        cards = previewCards.map((c) => ({
          ...c,
          ipa: phoneticsMap[c.term] || '',
        }));
      }

      const newSet = {
        id: 'set-' + Date.now(),
        title: finalTitle,
        description: `Tạo tự động từ ChatGPT • Chủ đề: ${topic || 'Tự do'} • Trình độ: ${level} • ${cards.length} từ`,
        createdAt: new Date().toISOString(),
        cards,
      };

      if (typeof onSaveSet === 'function') {
        onSaveSet(newSet, selectedFolderId || null);
      }

      toast(`🎉 Đã tạo thành công bộ từ "${finalTitle}"!`, { type: 'success' });
      onClose();
    } catch (err) {
      console.error('Error saving set:', err);
      setErrorMsg('Có lỗi xảy ra khi lưu học phần. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 680, width: '94%', maxHeight: '92vh', display: 'flex', flexDirection: 'column' }}
      >
        {/* Modal Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 8,
                background: 'linear-gradient(135deg, #10b981, #059669)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
                flexShrink: 0,
              }}
            >
              <Sparkles size={18} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 className="modal-title" style={{ margin: 0 }}>Tạo bộ từ vựng</h2>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    background: 'rgba(16, 185, 129, 0.15)',
                    color: '#10b981',
                    padding: '2px 8px',
                    borderRadius: 12,
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                  }}
                >
                  AI ChatGPT
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                Nhập chủ đề & trình độ → Chuyển sang ChatGPT tạo bảng → Dán kết quả vào học
              </div>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="modal-body" style={{ overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {errorMsg && (
            <div
              style={{
                background: 'rgba(255, 82, 99, 0.15)',
                border: '1px solid var(--accent-red)',
                color: '#ff8591',
                padding: '10px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <AlertCircle size={17} style={{ flexShrink: 0 }} />
              <div>{errorMsg}</div>
            </div>
          )}

          {/* SECTION 1: CẤU HÌNH YÊU CẦU ĐẦU VÀO */}
          <div
            style={{
              background: 'var(--bg-secondary, rgba(255, 255, 255, 0.03))',
              border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
              borderRadius: 12,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
              <span
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: '50%',
                  background: 'var(--accent-blue, #4255ff)',
                  color: '#fff',
                  fontSize: 11,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                1
              </span>
              <span>Yêu cầu đầu vào (Chủ đề & Trình độ)</span>
            </div>

            {/* Topic Input */}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                Chủ đề từ vựng (*)
              </label>
              <input
                type="text"
                className="form-input"
                placeholder="Ví dụ: Môi trường & Biến đổi khí hậu, IELTS Environment, Công nghệ..."
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                style={{ fontSize: 14 }}
              />
              {/* Quick Topic Chips */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {TOPIC_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setTopic(p)}
                    style={{
                      fontSize: 11,
                      padding: '3px 8px',
                      borderRadius: 6,
                      background: topic === p ? 'var(--accent-blue-light, rgba(66, 85, 255, 0.2))' : 'var(--bg-card-hover, rgba(255, 255, 255, 0.06))',
                      color: topic === p ? 'var(--accent-blue, #4255ff)' : 'var(--text-secondary)',
                      border: topic === p ? '1px solid var(--accent-blue)' : '1px solid transparent',
                      cursor: 'pointer',
                    }}
                  >
                    + {p}
                  </button>
                ))}
              </div>
            </div>

            {/* Level & Count Row */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
              {/* Level */}
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                  Trình độ (CEFR / IELTS)
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {LEVEL_PRESETS.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setLevel(lvl)}
                      style={{
                        fontSize: 12,
                        padding: '4px 10px',
                        borderRadius: 6,
                        background: level === lvl ? 'var(--accent-blue, #4255ff)' : 'var(--bg-card-hover, rgba(255, 255, 255, 0.06))',
                        color: level === lvl ? '#fff' : 'var(--text-primary)',
                        border: '1px solid var(--border-color, rgba(255, 255, 255, 0.1))',
                        fontWeight: level === lvl ? 600 : 400,
                        cursor: 'pointer',
                      }}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Count */}
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                  Số lượng từ
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  {COUNT_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCount(c)}
                      style={{
                        flex: 1,
                        fontSize: 12,
                        padding: '4px 0',
                        borderRadius: 6,
                        textAlign: 'center',
                        background: count === c ? 'var(--accent-blue, #4255ff)' : 'var(--bg-card-hover, rgba(255, 255, 255, 0.06))',
                        color: count === c ? '#fff' : 'var(--text-primary)',
                        border: '1px solid var(--border-color, rgba(255, 255, 255, 0.1))',
                        fontWeight: count === c ? 600 : 400,
                        cursor: 'pointer',
                      }}
                    >
                      {c} từ
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Nút hành động chính Mở ChatGPT */}
            <div style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleOpenChatGPT}
                style={{
                  width: '100%',
                  padding: '11px 16px',
                  fontSize: 14,
                  fontWeight: 700,
                  background: 'linear-gradient(135deg, #10b981, #059669)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  borderRadius: 8,
                }}
              >
                <Sparkles size={17} />
                <span>🚀 Mở ChatGPT & Tự động sao chép câu prompt</span>
                <ExternalLink size={15} style={{ opacity: 0.8 }} />
              </button>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', textAlign: 'center', marginTop: 6 }}>
                Hỗ trợ mở thẳng App ChatGPT trên điện thoại hoặc trình duyệt web. Prompt được copy sẵn vào bộ nhớ tạm.
              </div>
            </div>
          </div>

          {/* SECTION 2: DÁN KẾT QUẢ TỪ CHATGPT */}
          <div
            style={{
              background: 'var(--bg-secondary, rgba(255, 255, 255, 0.03))',
              border: hasOpenedGpt
                ? '1.5px solid var(--accent-blue, #4255ff)'
                : '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
              borderRadius: 12,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              transition: 'border 0.2s ease',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
                <span
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    background: previewCards.length > 0 ? '#10b981' : 'var(--text-secondary)',
                    color: '#fff',
                    fontSize: 11,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  2
                </span>
                <span>Dán bảng từ vựng từ ChatGPT</span>
                {previewCards.length > 0 && (
                  <span
                    style={{
                      fontSize: 11,
                      background: 'rgba(16, 185, 129, 0.15)',
                      color: '#10b981',
                      padding: '2px 8px',
                      borderRadius: 10,
                      fontWeight: 600,
                    }}
                  >
                    ✓ Nhận diện {previewCards.length} từ
                  </span>
                )}
              </div>

              {/* Nút dán nhanh 1 chạm */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handlePasteFromClipboard}
                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 10px' }}
                  title="Dán nội dung bảng từ bộ nhớ tạm điện thoại / máy tính"
                >
                  <Clipboard size={14} />
                  <span>Dán từ bộ nhớ tạm</span>
                </button>

                {pastedText && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPastedText('')}
                    style={{ fontSize: 12, padding: '4px 8px', color: 'var(--text-secondary)' }}
                    title="Xóa để dán lại"
                  >
                    <RotateCcw size={13} />
                    <span>Xóa</span>
                  </button>
                )}
              </div>
            </div>

            {/* Ô text rỗng chờ người dùng dán vào */}
            <textarea
              ref={pasteInputRef}
              className="form-textarea"
              placeholder={`Bảng kết quả từ ChatGPT sẽ dán vào đây...\nVí dụ định dạng bảng Markdown:\n| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |\n| 1 | conservation | n. | bảo tồn thiên nhiên | Conservation of forests is essential. |\n| 2 | biodegradable | adj. | có thể phân hủy sinh học | Plastic bags are not biodegradable. |`}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              style={{
                minHeight: 140,
                fontSize: 13,
                fontFamily: 'monospace',
                lineHeight: 1.5,
                background: 'var(--bg-tertiary, rgba(0, 0, 0, 0.15))',
              }}
            />

            {/* Live Preview List */}
            {previewCards.length > 0 && (
              <div
                style={{
                  background: 'var(--bg-card, rgba(255, 255, 255, 0.02))',
                  border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
                  borderRadius: 8,
                  padding: 10,
                  maxHeight: 180,
                  overflowY: 'auto',
                }}
              >
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Xem trước {Math.min(previewCards.length, 5)}/{previewCards.length} từ đầu tiên:
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {previewCards.slice(0, 5).map((card, idx) => (
                    <div
                      key={card.id || idx}
                      style={{
                        fontSize: 12.5,
                        padding: '6px 8px',
                        background: 'var(--bg-secondary, rgba(255, 255, 255, 0.04))',
                        borderRadius: 6,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, color: 'var(--accent-blue, #7282ff)' }}>
                          #{idx + 1} {card.term}
                        </span>
                        <span style={{ color: 'var(--text-primary)' }}>— {card.definition}</span>
                      </div>
                      {card.example && (
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                          "{card.example}"
                        </div>
                      )}
                    </div>
                  ))}
                  {previewCards.length > 5 && (
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', textAlign: 'center', paddingTop: 2 }}>
                      ...và {previewCards.length - 5} từ vựng khác
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* SECTION 3: THÔNG TIN HỌC PHẦN & LƯU TRỮ */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            {/* Title */}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                Tên học phần (*)
              </label>
              <input
                type="text"
                className="form-input"
                placeholder={effectiveTitle || 'Tên bộ từ vựng...'}
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                style={{ fontSize: 13 }}
              />
            </div>

            {/* Folder selection */}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontSize: 12, fontWeight: 600 }}>
                Thư mục lưu trữ (*)
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="form-select"
                  value={selectedFolderId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  style={{ flex: 1, fontSize: 13 }}
                >
                  <option value="" disabled>-- Chọn thư mục --</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      📁 {f.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Quick create folder if none or want new */}
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="+ Tên thư mục mới..."
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQuickCreateFolder();
                    }
                  }}
                  style={{ fontSize: 12, padding: '4px 8px' }}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleQuickCreateFolder}
                  disabled={!newFolderName.trim()}
                  style={{ fontSize: 12, padding: '4px 10px', flexShrink: 0 }}
                >
                  Tạo
                </button>
              </div>
            </div>
          </div>

          {/* Option Auto IPA */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
            <input
              type="checkbox"
              id="chk-auto-ipa-vocab"
              checked={autoGenerateIpa}
              onChange={(e) => setAutoGenerateIpa(e.target.checked)}
              style={{ width: 16, height: 16, accentColor: 'var(--accent-blue)', cursor: 'pointer' }}
            />
            <label htmlFor="chk-auto-ipa-vocab" style={{ fontSize: 13, color: 'var(--text-primary)', cursor: 'pointer', margin: 0 }}>
              Tự động tạo phiên âm IPA chuẩn giọng bản xứ cho từ vựng
            </label>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="modal-footer" style={{ borderTop: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))', padding: '12px 20px', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isLoading}>
            Hủy
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSaveSet}
            disabled={isLoading || previewCards.length === 0}
            style={{
              padding: '9px 18px',
              fontWeight: 700,
              fontSize: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {isLoading ? (
              <>
                <Loader2 size={16} className="spin-animate" />
                <span>Đang xử lý & lưu...</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={16} />
                <span>Hoàn tất & Lưu học phần {previewCards.length > 0 ? `(${previewCards.length} từ)` : ''}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
