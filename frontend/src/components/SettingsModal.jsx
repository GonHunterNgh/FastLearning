import React, { useState, useEffect } from 'react';
import { X, Key, Mic, Volume2, Save, Download, Upload, Check, Eye, EyeOff, Languages, FileText, FileSpreadsheet, Database, ExternalLink } from 'lucide-react';
import { getAppSettings, saveAppSettings } from '../services/storage';
import { playAudio } from '../services/api';
import {
  exportToAnkiTSV,
  exportToCSV,
  exportToJSON,
  importFromJSON,
  triggerBrowserDownload,
} from '../services/exportFolderEngine';

export default function SettingsModal({
  isOpen,
  onClose,
  sets = [],
  activeSetId,
  folders = [],
  onRestoreBackup,
  onRestoreSets,
  onSaveSettings,
}) {
  const [settings, setSettings] = useState(getAppSettings());
  const [exportTargetSetId, setExportTargetSetId] = useState(activeSetId || sets[0]?.id || '');
  const [showAzureKey, setShowAzureKey] = useState(false);
  const [showAiKey, setShowAiKey] = useState(false);
  const [isTestingAudio, setIsTestingAudio] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSettings(getAppSettings());
      setSavedSuccess(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleChange = (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    saveAppSettings(settings);
    if (onSaveSettings) {
      onSaveSettings(settings);
    }
    setSavedSuccess(true);
    setTimeout(() => {
      onClose();
    }, 600);
  };

  const handleTestVoice = async () => {
    setIsTestingAudio(true);
    try {
      await playAudio('Hello! This is Sonia from Azure Speech.', {
        voice: settings.speechVoice,
        rate: settings.speechRate,
      });
    } catch (e) {
      alert('Lỗi thử giọng đọc: ' + e.message);
    } finally {
      setIsTestingAudio(false);
    }
  };

  // Selected set for Anki / CSV export
  const selectedExportSet = sets.find((s) => s.id === exportTargetSetId) || sets[0];

  // Export Anki TSV
  const handleExportAnki = () => {
    if (!selectedExportSet) {
      alert('Chưa chọn học phần để xuất!');
      return;
    }
    const tsv = exportToAnkiTSV(selectedExportSet);
    const safeName = (selectedExportSet.title || 'deck').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_anki.txt`, tsv, 'text/tab-separated-values;charset=utf-8');
  };

  // Export CSV (Excel / Sheets)
  const handleExportCSV = () => {
    if (!selectedExportSet) {
      alert('Chưa chọn học phần để xuất!');
      return;
    }
    const csv = exportToCSV(selectedExportSet);
    const safeName = (selectedExportSet.title || 'deck').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_spreadsheet.csv`, csv, 'text/csv;charset=utf-8');
  };

  // Export Full JSON Backup
  const handleExportFullJSON = () => {
    const jsonStr = exportToJSON(sets, folders, settings);
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerBrowserDownload(`fastlearning_full_backup_${dateStr}.json`, jsonStr, 'application/json;charset=utf-8');
  };

  // Import JSON Backup (supports both legacy sets array & rich v1.0 backup)
  const handleImportJson = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const rawContent = event.target.result;
        let backupData;
        try {
          backupData = importFromJSON(rawContent);
        } catch {
          const legacy = JSON.parse(rawContent);
          if (Array.isArray(legacy) && legacy.length > 0) {
            backupData = { sets: legacy, folders: [], settings: {} };
          } else {
            throw new Error('Định dạng JSON không hợp lệ');
          }
        }

        if (onRestoreBackup) {
          onRestoreBackup(backupData);
        } else if (onRestoreSets) {
          onRestoreSets(backupData.sets);
        }
        alert(`Đã khôi phục thành công ${backupData.sets.length} học phần và ${backupData.folders?.length || 0} thư mục!`);
        onClose();
      } catch (err) {
        alert('Không thể đọc file JSON: ' + err.message);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Cài đặt API Key & Tùy chọn học tập</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {/* Azure TTS Configuration */}
          <div style={{ background: 'var(--bg-primary)', padding: 16, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Mic size={18} color="#7282ff" />
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff' }}>1. Cấu hình Azure Speech TTS (Mặc định: Sonia UK)</h3>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div className="form-group">
                <label className="form-label">Giọng đọc (Voice)</label>
                <select
                  className="form-input"
                  value={settings.speechVoice || 'en-GB-SoniaNeural'}
                  onChange={(e) => handleChange('speechVoice', e.target.value)}
                >
                  <optgroup label="🇬🇧 Giọng Anh (UK Accent) - Khuyên dùng">
                    <option value="en-GB-SoniaNeural">👩 en-GB-Sonia (Mặc định - Nữ Anh chuẩn BBC, thanh lịch & rõ âm)</option>
                    <option value="en-GB-RyanNeural">👨 en-GB-Ryan (Nam Anh - Chuẩn Oxford/IELTS quốc dân)</option>
                  </optgroup>
                  <optgroup label="🇺🇸 Giọng Mỹ (US Accent)">
                    <option value="en-US-Nova:DragonHDLatestNeural">🌟 en-US-Nova (Nữ Mỹ - Dragon HD, siêu tự nhiên & ấm áp)</option>
                    <option value="en-US-ChristopherNeural">🎙️ en-US-Christopher (Nam Mỹ - Chuẩn sách nói, rõ từng từ)</option>
                  </optgroup>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Tốc độ đọc (Speech Rate)</label>
                <select
                  className="form-input"
                  value={settings.speechRate || '0%'}
                  onChange={(e) => handleChange('speechRate', e.target.value)}
                >
                  <option value="-20%">Chậm (-20%)</option>
                  <option value="-10%">Hơi chậm (-10%)</option>
                  <option value="0%">Bình thường (Chuẩn 100%)</option>
                  <option value="+10%">Nhanh (+10%)</option>
                  <option value="+20%">Rất nhanh (+20%)</option>
                </select>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 12 }}>
              <label className="form-label">Azure Speech API Key (Tùy chọn ghi đè key server)</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showAzureKey ? 'text' : 'password'}
                  className="form-input"
                  placeholder="Mặc định sử dụng key trong file backend/.env"
                  value={settings.speechKey || ''}
                  onChange={(e) => handleChange('speechKey', e.target.value)}
                  style={{ paddingRight: 40 }}
                />
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  style={{ position: 'absolute', right: 4 }}
                  onClick={() => setShowAzureKey(!showAzureKey)}
                >
                  {showAzureKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 13, padding: '6px 12px' }}
                onClick={handleTestVoice}
                disabled={isTestingAudio}
              >
                <Volume2 size={15} />
                <span>{isTestingAudio ? 'Đang đọc thử...' : 'Nghe thử giọng Sonia'}</span>
              </button>
            </div>
          </div>

          {/* Card Display Preferences (Main Face) */}
          <div style={{ background: 'var(--bg-primary)', padding: 16, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Languages size={18} color="#f59e0b" />
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff' }}>2. Mặt thẻ hiển thị đầu tiên (Mặt chính)</h3>
            </div>

            <div className="form-group">
              <label className="form-label">Chọn nội dung hiển thị ở mặt trước của thẻ</label>
              <select
                className="form-input"
                value={settings.cardFrontSide || 'term'}
                onChange={(e) => handleChange('cardFrontSide', e.target.value)}
              >
                <option value="term">🇬🇧 Thuật ngữ Tiếng Anh trước (Mặc định: Tiếng Anh → Lật xem nghĩa Tiếng Việt)</option>
                <option value="definition">🇻🇳 Định nghĩa Tiếng Việt trước (Thử thách: Tiếng Việt → Suy ra Tiếng Anh)</option>
              </select>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6, display: 'block', lineHeight: 1.4 }}>
                💡 Khi chọn tiếng Việt trước: Thẻ hiển thị nghĩa tiếng Việt đầu tiên để bạn rèn luyện phản xạ nhớ lại từ vựng tiếng Anh trước khi lật thẻ.
              </span>
            </div>
          </div>

          {/* Groq Cloud AI Configuration */}
          <div style={{ background: 'var(--bg-primary)', padding: 16, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Key size={18} color="#f59e0b" />
                <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff' }}>
                  3. Cấu hình Groq Cloud AI (Sinh Từ & Phiên Âm IPA)
                </h3>
              </div>
              <span
                style={{
                  fontSize: 11,
                  background: 'rgba(35, 194, 137, 0.15)',
                  color: '#23c289',
                  padding: '2px 8px',
                  borderRadius: 12,
                  fontWeight: 700,
                }}
              >
                Miễn phí 100%
              </span>
            </div>

            {/* Step-by-step Guide Box */}
            <div
              style={{
                background: 'rgba(66, 85, 255, 0.08)',
                border: '1px solid rgba(66, 85, 255, 0.25)',
                borderRadius: 'var(--radius-md)',
                padding: '12px 14px',
                marginBottom: 14,
                fontSize: 13,
                lineHeight: 1.5,
              }}
            >
              <div style={{ fontWeight: 700, color: '#7282ff', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>📖 Hướng dẫn lấy Groq API Key miễn phí:</span>
                <a
                  href="https://console.groq.com/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    color: '#ffcd1f',
                    textDecoration: 'underline',
                    fontWeight: 700,
                    marginLeft: 'auto',
                  }}
                >
                  <span>Mở console.groq.com/keys</span>
                  <ExternalLink size={13} />
                </a>
              </div>
              <ol style={{ margin: 0, paddingLeft: 18, color: 'var(--text-secondary)' }}>
                <li>
                  Truy cập <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer" style={{ color: '#7282ff', fontWeight: 600 }}>console.groq.com/keys</a> và đăng nhập bằng <strong>Google</strong> hoặc <strong>GitHub</strong>.
                </li>
                <li>
                  Nhấp nút <strong>"Create API Key"</strong>, đặt tên bất kỳ (ví dụ: <code>QuizFast</code>) rồi bấm <strong>Submit</strong>.
                </li>
                <li>
                  Nhấp <strong>Copy</strong> mã khóa có tiền tố <code>gsk_...</code> và dán vào ô bên dưới.
                </li>
              </ol>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 12, marginBottom: 12 }}>
              <div className="form-group">
                <label className="form-label">Endpoint Groq</label>
                <input
                  type="text"
                  className="form-input"
                  value="https://api.groq.com/openai/v1"
                  disabled
                />
              </div>

              <div className="form-group">
                <label className="form-label">Model AI</label>
                <select
                  className="form-input"
                  value={settings.groqModel || 'llama-3.3-70b-versatile'}
                  onChange={(e) => handleChange('groqModel', e.target.value)}
                >
                  <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile (Khuyên dùng - Chuẩn nhất)</option>
                  <option value="llama-3.1-8b-instant">llama-3.1-8b-instant (Siêu nhanh ~100ms)</option>
                  <option value="mixtral-8x7b-32768">mixtral-8x7b-32768</option>
                </select>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Groq API Key (bắt đầu bằng gsk_...)</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showAiKey ? 'text' : 'password'}
                  className="form-input"
                  placeholder="Dán mã khóa gsk_... vào đây"
                  value={settings.groqApiKey || settings.opencodeApiKey || ''}
                  onChange={(e) => {
                    handleChange('groqApiKey', e.target.value);
                    handleChange('opencodeApiKey', e.target.value);
                  }}
                  style={{ paddingRight: 40 }}
                />
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  style={{ position: 'absolute', right: 4 }}
                  onClick={() => setShowAiKey(!showAiKey)}
                >
                  {showAiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>

          {/* Multi-Format Export & System Backup */}
          <div style={{ background: 'var(--bg-primary)', padding: 16, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Database size={18} color="#3ccfcf" />
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff' }}>
                4. Xuất dữ liệu đa nền tảng & Sao lưu toàn diện
              </h3>
            </div>

            {/* Set selection for export */}
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label className="form-label" style={{ fontSize: 12 }}>
                Chọn học phần cần xuất sang Anki hoặc Excel:
              </label>
              <select
                className="form-input"
                value={exportTargetSetId}
                onChange={(e) => setExportTargetSetId(e.target.value)}
                style={{ fontSize: 13 }}
              >
                {sets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.cards?.length || 0} thẻ)
                  </option>
                ))}
              </select>
            </div>

            {/* Set-specific Export Options */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', padding: '10px 12px', gap: 4, height: 'auto' }}
                onClick={handleExportAnki}
                title="Xuất sang định dạng Anki TSV kèm hình ảnh và HTML"
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#ffcd1f', fontWeight: 700, fontSize: 13 }}>
                  <FileText size={15} />
                  <span>Xuất file Anki (.txt)</span>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', textAlign: 'left' }}>
                  Chuẩn TSV import trực tiếp vào Anki Desktop / Mobile
                </span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', padding: '10px 12px', gap: 4, height: 'auto' }}
                onClick={handleExportCSV}
                title="Xuất bảng tính CSV chuẩn RFC 4180"
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#23b26d', fontWeight: 700, fontSize: 13 }}>
                  <FileSpreadsheet size={15} />
                  <span>Xuất file CSV (.csv)</span>
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', textAlign: 'left' }}>
                  Mở trực tiếp trên Excel hoặc Google Sheets
                </span>
              </button>
            </div>

            {/* Full System Backup & Restore */}
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>
                Sao lưu & Khôi phục toàn bộ kho dữ liệu (kèm Thư mục & Cấu hình):
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1, fontSize: 13 }}
                  onClick={handleExportFullJSON}
                >
                  <Download size={15} />
                  <span>Tải file Sao lưu JSON</span>
                </button>

                <label
                  className="btn btn-secondary"
                  style={{ flex: 1, cursor: 'pointer', textAlign: 'center', fontSize: 13 }}
                >
                  <Upload size={15} />
                  <span>Khôi phục từ JSON</span>
                  <input
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={handleImportJson}
                  />
                </label>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>
            Đóng
          </button>
          <button className="btn btn-primary" onClick={handleSave}>
            {savedSuccess ? <Check size={18} /> : <Save size={18} />}
            <span>{savedSuccess ? 'Đã lưu cấu hình!' : 'Lưu cài đặt'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
