import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { getAppSettings, saveAppSettings } from '../services/storage';
import { playAudio, updateUserReminderTime } from '../services/api';
import {
  exportToAnkiTSV,
  exportToCSV,
  exportToJSON,
  importFromJSON,
  triggerBrowserDownload,
} from '../services/exportFolderEngine';
import {
  requestAndSubscribePush,
  getNotificationPermissionState,
  isPushNotificationSupported,
} from '../services/pushNotification';
import { toast } from '../services/toast';
import { useModalGuards } from '../hooks/useModalGuards';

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
  const [isTestingAudio, setIsTestingAudio] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [pushStatus, setPushStatus] = useState(() => getNotificationPermissionState());
  const [isPushSubscribing, setIsPushSubscribing] = useState(false);
  const [pushMsg, setPushMsg] = useState('');
  const [reminderTime, setReminderTime] = useState(() => {
    try {
      const user = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
      return user.reminder_time || getAppSettings().reminderTime || '20:00';
    } catch {
      return '20:00';
    }
  });

  useEffect(() => {
    if (isOpen) {
      setSettings(getAppSettings());
      setSavedSuccess(false);
      setPushStatus(getNotificationPermissionState());
      setPushMsg('');
      try {
        const user = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
        if (user.reminder_time) {
          setReminderTime(user.reminder_time);
        }
      } catch {}
    }
  }, [isOpen]);

  const handleReminderTimeChange = async (e) => {
    const val = e.target.value;
    setReminderTime(val);
    handleChange('reminderTime', val);
    try {
      await updateUserReminderTime(val);
      try {
        const u = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
        u.reminder_time = val;
        localStorage.setItem('quizfast_user_v1', JSON.stringify(u));
      } catch {}
      setPushMsg(`✅ Đã lưu giờ nhắc học mỗi ngày: ${val}`);
    } catch (err) {
      console.warn('Could not sync reminder time:', err);
    }
  };

  const handleEnablePush = async () => {
    setIsPushSubscribing(true);
    setPushMsg('');
    try {
      await requestAndSubscribePush();
      setPushStatus('granted');
      setPushMsg('✅ Đã bật thông báo đẩy thành công! Thiết bị sẽ nhận được thông báo khi giáo viên giao bài.');
    } catch (err) {
      setPushMsg(`❌ ${err.message || 'Không thể đăng ký nhận thông báo.'}`);
    } finally {
      setIsPushSubscribing(false);
    }
  };

  useModalGuards(isOpen, onClose);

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
      toast('Lỗi thử giọng đọc: ' + e.message, { type: 'error' });
    } finally {
      setIsTestingAudio(false);
    }
  };

  // Selected set for Anki / CSV export
  const selectedExportSet = sets.find((s) => s.id === exportTargetSetId) || sets[0];

  // Export Anki TSV
  const handleExportAnki = () => {
    if (!selectedExportSet) {
      toast('Chưa chọn học phần để xuất!', { type: 'error' });
      return;
    }
    const tsv = exportToAnkiTSV(selectedExportSet);
    const safeName = (selectedExportSet.title || 'deck').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_anki.txt`, tsv, 'text/tab-separated-values;charset=utf-8');
  };

  // Export CSV (Excel / Sheets)
  const handleExportCSV = () => {
    if (!selectedExportSet) {
      toast('Chưa chọn học phần để xuất!', { type: 'error' });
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
        toast(`Đã khôi phục thành công ${backupData.sets.length} học phần!`, { type: 'success' });
        onClose();
      } catch (err) {
        toast('Không thể đọc file: ' + err.message, { type: 'error' });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog settings-modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header settings-modal-header">
          <h2 className="modal-title">Cài đặt</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body settings-modal-body">
          {/* 1. Âm thanh */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              1. Âm thanh
            </h3>

            <div className="settings-dual-grid" style={{ marginBottom: 10 }}>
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

              <div className="form-group" style={{ gap: 4 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Tốc độ</label>
                <select
                  className="form-input"
                  value={settings.speechRate || '0%'}
                  onChange={(e) => handleChange('speechRate', e.target.value)}
                  style={{ fontSize: 13, padding: '6px 10px' }}
                >
                  <option value="-20%">0.8x (Chậm)</option>
                  <option value="-10%">0.9x</option>
                  <option value="0%">1.0x (Chuẩn)</option>
                  <option value="+10%">1.1x</option>
                  <option value="+20%">1.2x (Nhanh)</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 12, padding: '6px 14px' }}
                onClick={handleTestVoice}
                disabled={isTestingAudio}
              >
                <span>{isTestingAudio ? 'Đang đọc...' : 'Nghe thử'}</span>
              </button>
            </div>
          </div>

          {/* 2. Mặt thẻ hiển thị */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              2. Mặt thẻ hiển thị
            </h3>

            <div className="form-group" style={{ gap: 4 }}>
              <select
                className="form-input"
                value={settings.cardFrontSide || 'term'}
                onChange={(e) => handleChange('cardFrontSide', e.target.value)}
                style={{ fontSize: 13, padding: '7px 10px' }}
              >
                <option value="term">Từ tiếng Anh trước</option>
                <option value="definition">Nghĩa tiếng Việt trước</option>
              </select>
            </div>
          </div>

          {/* 3. Trợ lý AI */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              3. Trợ lý AI Thông minh
            </h3>

            <div className="form-group" style={{ gap: 4 }}>
              <label className="form-label" style={{ fontSize: 12 }}>Mã kết nối AI (API Key)</label>
              <input
                type="password"
                className="form-input"
                placeholder="Dán mã gsk_... (console.groq.com)"
                value={settings.groqApiKey || settings.opencodeApiKey || ''}
                onChange={(e) => {
                  handleChange('groqApiKey', e.target.value);
                  handleChange('opencodeApiKey', e.target.value);
                }}
                style={{ fontSize: 13, padding: '7px 10px' }}
              />
            </div>
          </div>

          {/* 4. Xuất & Sao lưu */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              4. Xuất & Sao lưu
            </h3>

            {/* Set selection for export */}
            <div className="form-group" style={{ marginBottom: 8, gap: 4 }}>
              <label className="form-label" style={{ fontSize: 11 }}>
                Bộ từ:
              </label>
              <select
                className="form-input"
                value={exportTargetSetId}
                onChange={(e) => setExportTargetSetId(e.target.value)}
                style={{ fontSize: 12, padding: '6px 8px' }}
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
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '7px 10px' }}
                onClick={handleExportAnki}
                title="Xuất file Anki (.txt)"
              >
                <span style={{ fontWeight: 600, fontSize: 12 }}>Xuất Anki</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '7px 10px' }}
                onClick={handleExportCSV}
                title="Xuất file CSV (.csv)"
              >
                <span style={{ fontWeight: 600, fontSize: 12 }}>Xuất Excel</span>
              </button>
            </div>

            {/* 4. Thông báo đẩy Web Push (iPhone PWA / Android / Máy tính) */}
            <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', marginTop: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                  4. Thông báo nhắc học (Web Push)
                </h3>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 12,
                    background: pushStatus === 'granted' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(234, 179, 8, 0.15)',
                    color: pushStatus === 'granted' ? '#22c55e' : '#eab308',
                  }}
                >
                  {pushStatus === 'granted' ? '🟢 Đã kích hoạt' : '⚠️ Chưa bật'}
                </span>
              </div>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 10px', lineHeight: 1.4 }}>
                Nhận thông báo khi giáo viên đăng bài mới hoặc nhắc nhở từ vựng đến hạn ôn tập (Hỗ trợ màn hình khóa iPhone khi Add to Home Screen và Android).
              </p>

              {pushMsg && (
                <div style={{ fontSize: 12, padding: '6px 10px', borderRadius: 6, marginBottom: 8, background: 'rgba(66, 85, 255, 0.12)', color: '#7282ff' }}>
                  {pushMsg}
                </div>
              )}

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleEnablePush}
                disabled={isPushSubscribing}
                style={{ width: '100%', fontSize: 12, padding: '8px 12px', justifyContent: 'center' }}
              >
                {isPushSubscribing ? 'Đang xử lý...' : pushStatus === 'granted' ? '🔔 Cập nhật lại quyền nhận thông báo' : '🔔 Bật thông báo đẩy trên thiết bị này'}
              </button>

              {/* Daily Reminder Time Picker — Mobile/PWA only */}
              <div className="reminder-time-mobile-only" style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      ⏰ Giờ nhắc học mỗi ngày
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      Tự động nhắc các bộ từ đến hạn ôn tập
                    </div>
                  </div>
                  <input
                    type="time"
                    value={reminderTime}
                    onChange={handleReminderTimeChange}
                    style={{
                      width: '110px',
                      padding: '5px 8px',
                      fontSize: '13px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-color)',
                      textAlign: 'center',
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Full System Backup & Restore */}
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1, fontSize: 12, padding: '7px 10px' }}
                  onClick={handleExportFullJSON}
                >
                  <span>Sao lưu (JSON)</span>
                </button>

                <label
                  className="btn btn-secondary"
                  style={{ flex: 1, cursor: 'pointer', textAlign: 'center', fontSize: 12, padding: '7px 10px' }}
                >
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
            <span>{savedSuccess ? 'Đã lưu!' : 'Lưu cài đặt'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
