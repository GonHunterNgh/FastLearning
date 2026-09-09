import React, { useState, useEffect } from 'react';
import { X, Key, Mic, Volume2, Save, Download, Upload, Check, Eye, EyeOff } from 'lucide-react';
import { getAppSettings, saveAppSettings } from '../services/storage';
import { playAudio, fetchServerConfig } from '../services/api';

export default function SettingsModal({
  isOpen,
  onClose,
  sets = [],
  onRestoreSets,
}) {
  const [settings, setSettings] = useState(getAppSettings());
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
    setSavedSuccess(true);
    setTimeout(() => {
      onClose();
    }, 600);
  };

  const handleTestVoice = async () => {
    setIsTestingAudio(true);
    try {
      await playAudio('Hello! This is Jenny from Azure Speech.', {
        voice: settings.speechVoice,
        rate: settings.speechRate,
      });
    } catch (e) {
      alert('Lỗi thử giọng đọc: ' + e.message);
    } finally {
      setIsTestingAudio(false);
    }
  };

  // Export JSON
  const handleExportData = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(sets, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `quizlet_jenny_backup_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Import JSON
  const handleImportJson = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const imported = JSON.parse(event.target.result);
        if (Array.isArray(imported) && imported.length > 0) {
          if (onRestoreSets) onRestoreSets(imported);
          alert(`Đã khôi phục thành công ${imported.length} học phần!`);
          onClose();
        } else {
          alert('File JSON không hợp lệ.');
        }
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
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff' }}>1. Cấu hình Azure Speech (Giọng Jenny)</h3>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div className="form-group">
                <label className="form-label">Giọng đọc (Voice)</label>
                <select
                  className="form-input"
                  value={settings.speechVoice || 'en-US-JennyNeural'}
                  onChange={(e) => handleChange('speechVoice', e.target.value)}
                >
                  <option value="en-US-Nova:DragonHDLatestNeural">🌟 en-US-Nova (Dragon HD - Siêu tự nhiên, ấm áp như người thật)</option>
                  <option value="en-US-Ava:DragonHDLatestNeural">✨ en-US-Ava (Dragon HD - Chuẩn phòng thu, cực nét từng âm)</option>
                  <option value="en-US-ChristopherNeural">🎙️ en-US-Christopher (Chuẩn sách nói Audiobook - Đĩnh đạc, rõ từng chữ)</option>
                  <option value="en-US-AriaNeural">👩 en-US-AriaNeural (Chuẩn giáo dục - Tròn vành rõ âm cuối)</option>
                  <option value="en-US-JennyNeural">👩 en-US-JennyNeural (Trợ lý tự nhiên - Thân thiện)</option>
                  <option value="en-US-GuyNeural">👨 en-US-GuyNeural (Nam Mỹ - Trầm ấm, chuẩn mực)</option>
                  <option value="en-GB-RyanNeural">🇬🇧 en-GB-RyanNeural (Anh-Anh BBC - Cực chuẩn luyện thi IELTS)</option>
                  <option value="vi-VN-HoaiMyNeural">🇻🇳 vi-VN-HoaiMyNeural (Nữ Việt Nam)</option>
                  <option value="vi-VN-NamMinhNeural">🇻🇳 vi-VN-NamMinhNeural (Nam Việt Nam)</option>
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
                <span>{isTestingAudio ? 'Đang đọc thử...' : 'Nghe thử giọng Jenny'}</span>
              </button>
            </div>
          </div>

          {/* OpenCode Zen Configuration */}
          <div style={{ background: 'var(--bg-primary)', padding: 16, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Key size={18} color="#23b26d" />
              <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff' }}>2. Cấu hình OpenCode Zen (AI Sinh Từ)</h3>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 12, marginBottom: 12 }}>
              <div className="form-group">
                <label className="form-label">Endpoint OpenCode Zen</label>
                <input
                  type="text"
                  className="form-input"
                  value={settings.opencodeZenBaseUrl || 'https://opencode.ai/zen/v1'}
                  disabled
                />
              </div>

              <div className="form-group">
                <label className="form-label">Model AI</label>
                <select
                  className="form-input"
                  value={settings.opencodeModel || 'zen-default'}
                  onChange={(e) => handleChange('opencodeModel', e.target.value)}
                >
                  <option value="zen-default">zen-default (Khuyên dùng)</option>
                  <option value="zen-fast">zen-fast (Tốc độ cao)</option>
                  <option value="zen-advanced">zen-advanced</option>
                </select>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">OpenCode Zen API Key (hoặc nhập vào file backend/.env)</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showAiKey ? 'text' : 'password'}
                  className="form-input"
                  placeholder="Nhập OpenCode API key của bạn vào đây..."
                  value={settings.opencodeApiKey || ''}
                  onChange={(e) => handleChange('opencodeApiKey', e.target.value)}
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

          {/* Backup & Restore */}
          <div style={{ background: 'var(--bg-primary)', padding: 16, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: '#ffffff', marginBottom: 12 }}>
              3. Sao lưu & Khôi phục học phần
            </h3>
            <div style={{ display: 'flex', gap: 12 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={handleExportData}
              >
                <Download size={16} />
                <span>Xuất file JSON sao lưu</span>
              </button>

              <label
                className="btn btn-secondary"
                style={{ flex: 1, cursor: 'pointer', textAlign: 'center' }}
              >
                <Upload size={16} />
                <span>Nhập file JSON đã lưu</span>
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
