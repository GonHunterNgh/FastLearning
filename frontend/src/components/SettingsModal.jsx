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
      await playAudio('Hello, welcome to FastLearning!', {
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
        alert(`Đã khôi phục thành công ${backupData.sets.length} học phần!`);
        onClose();
      } catch (err) {
        alert('Không thể đọc file: ' + err.message);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header" style={{ padding: '14px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Key size={18} color="#7282ff" />
            <h2 className="modal-title" style={{ fontSize: 16 }}>Cài đặt</h2>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Azure TTS Configuration */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Mic size={15} color="#7282ff" />
              <h3 style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>1. Âm thanh</h3>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 0.7fr', gap: 10, marginBottom: 8 }}>
              <div className="form-group" style={{ gap: 4 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Giọng đọc</label>
                <select
                  className="form-input"
                  value={settings.speechVoice || 'en-GB-SoniaNeural'}
                  onChange={(e) => handleChange('speechVoice', e.target.value)}
                  style={{ fontSize: 13, padding: '6px 10px' }}
                >
                  <option value="en-GB-SoniaNeural">Giọng 1 (Nữ Anh)</option>
                  <option value="en-GB-RyanNeural">Giọng 2 (Nam Anh)</option>
                  <option value="en-US-Nova:DragonHDLatestNeural">Giọng 3 (Nữ Mỹ)</option>
                  <option value="en-US-ChristopherNeural">Giọng 4 (Nam Mỹ)</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Tốc độ</label>
                <select
                  className="form-input"
                  value={settings.speechRate || '0%'}
                  onChange={(e) => handleChange('speechRate', e.target.value)}
                >
                  <option value="-20%">0.8x (Chậm)</option>
                  <option value="-10%">0.9x</option>
                  <option value="0%">1.0x (Chuẩn)</option>
                  <option value="+10%">1.1x</option>
                  <option value="+20%">1.2x (Nhanh)</option>
                </select>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 10 }}>
              <label className="form-label">Azure Speech Key (Tuỳ chọn)</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showAzureKey ? 'text' : 'password'}
                  className="form-input"
                  placeholder="Mặc định hệ thống"
                  value={settings.speechKey || ''}
                  onChange={(e) => handleChange('speechKey', e.target.value)}
                  style={{ paddingRight: 36 }}
                />
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  style={{ position: 'absolute', right: 4 }}
                  onClick={() => setShowAzureKey(!showAzureKey)}
                >
                  {showAzureKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 12, padding: '5px 10px' }}
                onClick={handleTestVoice}
                disabled={isTestingAudio}
              >
                <Volume2 size={14} />
                <span>{isTestingAudio ? 'Đang đọc...' : 'Nghe thử'}</span>
              </button>
            </div>
          </div>

          {/* Card Display Preferences (Main Face) */}
          <div style={{ background: 'var(--bg-primary)', padding: '10px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Languages size={15} color="#f59e0b" />
              <h3 style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>2. Mặt thẻ hiển thị</h3>
            </div>

            <div className="form-group" style={{ gap: 4 }}>
              <select
                className="form-input"
                value={settings.cardFrontSide || 'term'}
                onChange={(e) => handleChange('cardFrontSide', e.target.value)}
                style={{ fontSize: 13, padding: '6px 10px' }}
              >
                <option value="term">🇬🇧 Tiếng Anh trước (Mặc định)</option>
                <option value="definition">🇻🇳 Tiếng Việt trước</option>
              </select>
            </div>
          </div>

          {/* Groq Cloud AI Configuration */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Key size={15} color="#f59e0b" />
                <h3 style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>
                  3. AI Groq (Phiên âm & Định nghĩa)
                </h3>
              </div>
              <span
                style={{
                  fontSize: 10,
                  background: 'rgba(35, 194, 137, 0.15)',
                  color: '#23c289',
                  padding: '2px 8px',
                  borderRadius: 12,
                  fontWeight: 700,
                }}
              >
                Miễn phí
              </span>
            </div>

            {/* Concise Tip Box */}
            <div
              style={{
                background: 'rgba(66, 85, 255, 0.08)',
                border: '1px solid rgba(66, 85, 255, 0.25)',
                borderRadius: 'var(--radius-md)',
                padding: '7px 10px',
                marginBottom: 8,
                fontSize: 11.5,
                color: 'var(--text-secondary)',
                lineHeight: 1.4,
              }}
            >
              💡 Lấy key tại{' '}
              <a
                href="https://console.groq.com/keys"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#ffcd1f', fontWeight: 700, textDecoration: 'underline' }}
              >
                console.groq.com/keys
              </a>{' '}
              (đăng nhập → tạo key rồi dán vào ô bên dưới).
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 0.7fr', gap: 10 }}>
              <div className="form-group" style={{ gap: 4 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Groq API Key</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    type={showAiKey ? 'text' : 'password'}
                    className="form-input"
                    placeholder="Dán mã gsk_..."
                    value={settings.groqApiKey || settings.opencodeApiKey || ''}
                    onChange={(e) => {
                      handleChange('groqApiKey', e.target.value);
                      handleChange('opencodeApiKey', e.target.value);
                    }}
                    style={{ paddingRight: 36, fontSize: 13, padding: '6px 36px 6px 10px' }}
                  />
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ position: 'absolute', right: 4 }}
                    onClick={() => setShowAiKey(!showAiKey)}
                  >
                    {showAiKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="form-group" style={{ gap: 4 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Model AI</label>
                <select
                  className="form-input"
                  value={settings.groqModel || 'llama-3.3-70b-versatile'}
                  onChange={(e) => handleChange('groqModel', e.target.value)}
                  style={{ fontSize: 13, padding: '6px 10px' }}
                >
                  <option value="llama-3.3-70b-versatile">Llama 3.3 70B</option>
                  <option value="llama-3.1-8b-instant">Llama 3.1 8B</option>
                  <option value="mixtral-8x7b-32768">Mixtral 8x7B</option>
                </select>
              </div>
            </div>
          </div>

          {/* Multi-Format Export & System Backup */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Database size={15} color="#3ccfcf" />
              <h3 style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>
                4. Xuất & Sao lưu
              </h3>
            </div>

            {/* Set selection for export */}
            <div className="form-group" style={{ marginBottom: 8, gap: 4 }}>
              <label className="form-label" style={{ fontSize: 11 }}>
                Học phần:
              </label>
              <select
                className="form-input"
                value={exportTargetSetId}
                onChange={(e) => setExportTargetSetId(e.target.value)}
                style={{ fontSize: 12, padding: '5px 8px' }}
              >
                {sets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.cards?.length || 0} thẻ)
                  </option>
                ))}
              </select>
            </div>

            {/* Set-specific Export Options */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '6px 10px' }}
                onClick={handleExportAnki}
                title="Xuất file Anki (.txt)"
              >
                <FileText size={13} color="#ffcd1f" />
                <span style={{ fontWeight: 600, fontSize: 12 }}>Xuất Anki</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '6px 10px' }}
                onClick={handleExportCSV}
                title="Xuất file CSV (.csv)"
              >
                <FileSpreadsheet size={13} color="#23c289" />
                <span style={{ fontWeight: 600, fontSize: 12 }}>Xuất Excel</span>
              </button>
            </div>

            {/* Full System Backup & Restore */}
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1, fontSize: 12, padding: '6px 10px' }}
                  onClick={handleExportFullJSON}
                >
                  <Download size={13} />
                  <span>Sao lưu (JSON)</span>
                </button>

                <label
                  className="btn btn-secondary"
                  style={{ flex: 1, cursor: 'pointer', textAlign: 'center', fontSize: 12, padding: '6px 10px' }}
                >
                  <Upload size={13} />
                  <span>Khôi phục (JSON)</span>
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

        <div className="modal-footer" style={{ padding: '12px 20px' }}>
          <button className="btn btn-ghost" onClick={onClose}>
            Đóng
          </button>
          <button className="btn btn-primary" onClick={handleSave}>
            {savedSuccess ? <Check size={16} /> : <Save size={16} />}
            <span>{savedSuccess ? 'Đã lưu!' : 'Lưu'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
