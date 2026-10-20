import React, { useState, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { getAppSettings, saveAppSettings } from '../services/storage';
import { stopAudio, updateUserReminderTime } from '../services/api';
import {
  KOKORO_VOICES,
  DEFAULT_KOKORO_VOICE,
  KOKORO_MODEL_SIZE_MB,
  kokoroClient,
  rateToKokoroSpeed,
} from '../services/kokoroClient';
import {
  exportToAnkiTSV,
  exportToCSV,
  exportFolderToCSV,
  exportToJSON,
  importFromJSON,
  triggerBrowserDownload,
} from '../services/exportFolderEngine';
import {
  requestAndSubscribePush,
  getNotificationPermissionState,
  ensurePushSubscription,
} from '../services/pushNotification';
import { toast } from '../services/toast';
import { useModalGuards } from '../hooks/useModalGuards';
import { audioEngine } from '../services/audioEngine';

export default function SettingsModal({
  isOpen,
  onClose,
  sets = [],
  activeSetId,
  folders = [],
  onRestoreBackup,
  onRestoreSets,
  onSaveSettings,
  currentUser: propUser,
}) {
  const currentUser = propUser || (() => {
    try {
      return JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
    } catch {
      return null;
    }
  })();
  const [settings, setSettings] = useState(getAppSettings());
  const [exportTargetSetId, setExportTargetSetId] = useState(activeSetId || sets[0]?.id || '');
  const [exportTargetFolderId, setExportTargetFolderId] = useState(folders[0]?.id || '');
  const [isTestingAudio, setIsTestingAudio] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const kokoroAudioRef = useRef(null);
  const previewAudioRef = kokoroAudioRef;
  const kokoroUrlRef = useRef(null);
  const SYSTEM_FIXED_REMINDER_TIMES = ['07:59', '12:29', '20:29'];
  const MAX_DAILY_REMINDERS = 3;
  const MAX_CUSTOM_REMINDERS = MAX_DAILY_REMINDERS;
  const MAX_TOTAL_REMINDERS = 6;
  const parseStoredReminderTimes = () => {
    try {
      const user = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
      const appCfg = getAppSettings();
      let rawList = [];
      if (Array.isArray(user.reminder_times) && user.reminder_times.length > 0) {
        rawList = user.reminder_times;
      } else if (typeof user.reminder_times === 'string' && user.reminder_times.trim()) {
        rawList = user.reminder_times.split(',').map((s) => s.trim()).filter(Boolean);
      } else if (Array.isArray(appCfg.reminderTimes) && appCfg.reminderTimes.length > 0) {
        rawList = appCfg.reminderTimes;
      } else {
        const single = user.reminder_time || appCfg.reminderTime || '21:00';
        rawList = String(single).split(',').map((s) => s.trim()).filter(Boolean);
      }
      const filtered = rawList.filter((t) => !SYSTEM_FIXED_REMINDER_TIMES.includes(t)).slice(0, MAX_CUSTOM_REMINDERS);
      return filtered.length > 0 ? filtered : ['21:00'];
    } catch {
      return ['21:00'];
    }
  };

  const getDaypartLabel = (hhmm) => {
    const hour = parseInt(String(hhmm || '20:00').split(':')[0], 10);
    if (Number.isNaN(hour)) return '🌙 Buổi tối';
    if (hour < 11) return '🌅 Buổi sáng';
    if (hour < 14) return '🍱 Buổi trưa';
    if (hour < 18) return '🌤️ Buổi chiều';
    return '🌙 Buổi tối';
  };

  const [pushStatus, setPushStatus] = useState(() => getNotificationPermissionState());
  const [isPushSubscribing, setIsPushSubscribing] = useState(false);
  const [pushMsg, setPushMsg] = useState('');
  const [reminderTimes, setReminderTimes] = useState(() => parseStoredReminderTimes());
  const reminderTime = reminderTimes[0] || '21:00';

  useEffect(() => {
    if (isOpen) {
      setSettings(getAppSettings());
      setSavedSuccess(false);
      setPushStatus(getNotificationPermissionState());
      setPushMsg('');
      setReminderTimes(parseStoredReminderTimes());
    }
  }, [isOpen]);

  const syncReminderTimes = async (nextTimes) => {
    const cleaned = Array.from(new Set(nextTimes.map((t) => String(t).trim()).filter((t) => Boolean(t) && !SYSTEM_FIXED_REMINDER_TIMES.includes(t)))).slice(0, MAX_CUSTOM_REMINDERS);
    if (cleaned.length === 0) return;
    setReminderTimes(cleaned);
    handleChange('reminderTime', cleaned[0]);
    handleChange('reminderTimes', cleaned);
    try {
      const res = await updateUserReminderTime(cleaned);
      const savedList = Array.isArray(res?.reminder_times) && res.reminder_times.length > 0 ? res.reminder_times : cleaned;
      setReminderTimes(savedList);
      try {
        const u = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
        u.reminder_time = savedList[0];
        u.reminder_times = savedList;
        localStorage.setItem('quizfast_user_v1', JSON.stringify(u));
      } catch {}
      if (pushStatus === 'granted') {
        ensurePushSubscription(currentUser?.id).catch((err) => console.warn(err));
      }
      // Lược bỏ thông báo in ra màn hình gây phiền toái
      setPushMsg('');
    } catch (err) {
      setPushMsg(`❌ ${err.message || 'Không lưu được giờ nhắc học.'}`);
      console.warn('Could not sync reminder times:', err);
    }
  };

  const handleSlotTimeChange = (index, val) => {
    if (!val) return;
    if (SYSTEM_FIXED_REMINDER_TIMES.includes(val)) {
      setPushMsg(`⚠️ Khung giờ ${val} là giờ cố định của hệ thống. Vui lòng chọn giờ khác.`);
      return;
    }
    if (reminderTimes.some((t, idx) => idx !== index && t === val)) {
      setPushMsg(`⚠️ Khung giờ ${val} đã có sẵn. Vui lòng chọn giờ khác.`);
      return;
    }
    setPushMsg('');
    const next = reminderTimes.map((t, idx) => (idx === index ? val : t));
    // Cập nhật state nội bộ mượt mà, không gọi API hay re-render App để không bị văng picker trên iPhone
    setReminderTimes(next);
  };

  const handleSlotBlur = async () => {
    await syncReminderTimes(reminderTimes);
  };

  const handleAddReminderSlot = async () => {
    if (reminderTimes.length >= MAX_CUSTOM_REMINDERS) {
      setPushMsg(`⚠️ Bạn chỉ được đặt tối đa ${MAX_CUSTOM_REMINDERS} khung giờ riêng (tổng tối đa ${MAX_TOTAL_REMINDERS} thông báo/ngày).`);
      return;
    }
    const candidates = ['09:00', '15:00', '21:00', '06:30', '18:00', '22:00'];
    const nextSlot = candidates.find((c) => !reminderTimes.includes(c) && !SYSTEM_FIXED_REMINDER_TIMES.includes(c)) || '15:00';
    await syncReminderTimes([...reminderTimes, nextSlot]);
  };

  const handleRemoveReminderSlot = async (index) => {
    if (reminderTimes.length <= 1) return;
    const next = reminderTimes.filter((_, idx) => idx !== index);
    await syncReminderTimes(next);
  };

  const handleEnablePush = async () => {
    if (getNotificationPermissionState() === 'denied') {
      setPushMsg('Đã tắt trong hệ thống. Mở Cài đặt iPhone > Thông báo để bật lại.');
      return;
    }
    setIsPushSubscribing(true);
    setPushMsg('');
    try {
      await requestAndSubscribePush();
      setPushStatus('granted');
      setPushMsg('✅ Đã bật nhắc học!');
    } catch (err) {
      setPushMsg(`❌ ${err.message || 'Không bật được nhắc học.'}`);
    } finally {
      setIsPushSubscribing(false);
    }
  };

  const [kokoroState, setKokoroState] = useState(() => ({
    status: kokoroClient.status,
    progress: kokoroClient.progress,
    error: kokoroClient.error,
  }));
  const kokoroPercent = typeof kokoroState.progress?.progress === 'number' && Number.isFinite(kokoroState.progress.progress)
    ? Math.min(100, Math.max(0, Math.round(kokoroState.progress.progress)))
    : 0;

  useEffect(() => {
    const unsub = kokoroClient.subscribe(setKokoroState);
    return unsub;
  }, []);

  const stopAllTestingAudio = () => {
    stopAudio();
    if (kokoroAudioRef.current) {
      try {
        kokoroAudioRef.current.pause();
        kokoroAudioRef.current.currentTime = 0;
      } catch (_) {}
      kokoroAudioRef.current = null;
    }
    setIsTestingAudio(false);
  };

  const handleModalClose = () => {
    stopAllTestingAudio();
    onClose();
  };

  useEffect(() => {
    return () => {
      stopAllTestingAudio();
    };
  }, [isOpen]);

  const [isClearingCache, setIsClearingCache] = useState(false);
  const [cacheClearMsg, setCacheClearMsg] = useState('');
  const [audioStats, setAudioStats] = useState({ count: 0, estimatedBytes: 0 });

  const refreshStats = async () => {
    try {
      const stats = await kokoroClient.getStats();
      setAudioStats(stats);
    } catch (_) {}
  };

  useEffect(() => {
    if (isOpen) {
      refreshStats();
    }
  }, [isOpen]);

  const handleClearCache = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    setCacheClearMsg('');
    try {
      await kokoroClient.deleteModelCache();
      await kokoroClient.clearCache();
      setCacheClearMsg('✅ Đã xoá sạch cache AI và mô hình. Lần phát âm kế tiếp sẽ tải lại mô hình mới.');
      toast('Đã xoá cache AI thành công', { type: 'success' });
      await refreshStats();
    } catch (err) {
      setCacheClearMsg('❌ Lỗi khi xoá cache: ' + (err.message || String(err)));
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleDeleteModelOnly = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    setCacheClearMsg('');
    try {
      await kokoroClient.deleteModelCache();
      setCacheClearMsg('✅ Đã xoá mô hình AI. Lần phát âm kế tiếp sẽ tải lại mô hình mới.');
      toast('Đã xoá mô hình AI', { type: 'success' });
    } catch (err) {
      setCacheClearMsg('❌ Lỗi khi xoá mô hình: ' + (err.message || String(err)));
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleClearWordsOnly = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    setCacheClearMsg('');
    try {
      await kokoroClient.clearCache();
      setCacheClearMsg('✅ Đã xoá toàn bộ từ đã tải. Mô hình AI vẫn giữ nguyên.');
      toast('Đã xoá từ đã tải', { type: 'success' });
      await refreshStats();
    } catch (err) {
      setCacheClearMsg('❌ Lỗi khi xoá từ: ' + (err.message || String(err)));
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleTestKokoroVoice = async () => {
    if (isTestingAudio) return;
    stopAllTestingAudio();

    setIsTestingAudio(true);
    let hasHandledError = false;
    const handleError = (msg) => {
      if (hasHandledError) return;
      hasHandledError = true;
      setIsTestingAudio(false);
      toast(msg, { type: 'error' });
    };

    try {
      const voice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
      const speed = rateToKokoroSpeed(settings.speechRate || '0%');
      const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
      const cleanBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
      const previewUrl = `${cleanBase}/audio/previews/${voice}.wav`;
      const audio = new Audio(previewUrl);
      previewAudioRef.current = audio;

      if (typeof audio.preservesPitch !== 'undefined') {
        audio.preservesPitch = true;
      } else if (typeof audio.webkitPreservesPitch !== 'undefined') {
        audio.webkitPreservesPitch = true;
      }

      if (speed && speed !== 1.0 && typeof audio.playbackRate === 'number') {
        try {
          audio.playbackRate = speed;
        } catch (_) {}
      }

      audio.onended = () => {
        setIsTestingAudio(false);
        previewAudioRef.current = null;
      };
      audio.onerror = () => {
        handleError('Không thể tải file nghe thử');
      };
      await audio.play();
    } catch (err) {
      if (err?.name === 'AbortError') {
        setIsTestingAudio(false);
        return;
      }
      handleError('Lỗi khi nghe thử giọng: ' + (err.message || String(err)));
    }
  };

  useModalGuards(isOpen, handleModalClose);

  if (!isOpen) return null;

  const handleChange = (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    saveAppSettings(settings);
    if (settings.speechVoice) {
      audioEngine.onVoiceChange(settings.speechVoice, undefined, settings);
    }
    if (onSaveSettings) {
      onSaveSettings(settings);
    }
    setSavedSuccess(true);
    setTimeout(() => {
      handleModalClose();
    }, 600);
  };

  const selectedExportSet = sets.find((s) => s.id === exportTargetSetId) || sets[0];

  const handleExportAnki = () => {
    if (!selectedExportSet) {
      toast('Chưa chọn học phần để xuất!', { type: 'error' });
      return;
    }
    const tsv = exportToAnkiTSV(selectedExportSet);
    const safeName = (selectedExportSet.title || 'deck').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_anki.txt`, tsv, 'text/tab-separated-values;charset=utf-8');
  };

  const handleExportCSV = () => {
    if (!selectedExportSet) {
      toast('Chưa chọn học phần để xuất!', { type: 'error' });
      return;
    }
    const csv = exportToCSV(selectedExportSet);
    const safeName = (selectedExportSet.title || 'deck').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_spreadsheet.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleExportFolderCSV = () => {
    const selectedFolder = folders.find((f) => f.id === exportTargetFolderId) || folders[0];
    if (!selectedFolder) {
      toast('Chưa chọn thư mục để xuất!', { type: 'error' });
      return;
    }
    const csv = exportFolderToCSV(selectedFolder, sets);
    const safeName = (selectedFolder.name || 'folder').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_folder.csv`, csv, 'text/csv;charset=utf-8');
    toast(`Đã xuất thư mục "${selectedFolder.name}" thành công!`, { type: 'success' });
  };

  const handleExportFullJSON = () => {
    const jsonStr = exportToJSON(sets, folders, settings);
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerBrowserDownload(`fastlearning_full_backup_${dateStr}.json`, jsonStr, 'application/json;charset=utf-8');
  };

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
        handleModalClose();
      } catch (err) {
        toast('Không thể đọc file: ' + err.message, { type: 'error' });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="modal-overlay" onClick={handleModalClose}>
      <div className="modal-dialog settings-modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header settings-modal-header">
          <h2 className="modal-title">Cài đặt</h2>
          <button className="btn btn-icon btn-ghost" onClick={handleModalClose} title="Đóng (Esc)">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body settings-modal-body">
          {/* 1. Giọng đọc */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                1. Giọng đọc
              </h3>
              {kokoroState.status === 'ready' && (
                <span
                  className="badge-kokoro-ready"
                  style={{
                    fontSize: 11,
                    color: '#10b981',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
                  Đã sẵn sàng ngoại tuyến
                </span>
              )}
            </div>

            {/* Visual progress bar when loading model */}
            {kokoroState.status === 'loading' && (
              <div
                className="kokoro-progress-card"
                style={{
                  background: 'rgba(59, 130, 246, 0.08)',
                  border: '1px solid rgba(59, 130, 246, 0.3)',
                  borderRadius: 'var(--radius-sm, 6px)',
                  padding: '8px 12px',
                  marginBottom: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    marginBottom: 6,
                  }}
                >
                  <span>Đang tải gói AI ngoại tuyến: {kokoroPercent}%</span>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    ~${KOKORO_MODEL_SIZE_MB} MB
                  </span>
                </div>
                <div
                  style={{
                    width: '100%',
                    height: 6,
                    background: 'rgba(148, 163, 184, 0.25)',
                    borderRadius: 3,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${kokoroPercent}%`,
                      height: '100%',
                      background: 'linear-gradient(90deg, #3b82f6, #10b981)',
                      borderRadius: 3,
                      transition: 'width 0.25s ease',
                    }}
                  />
                </div>
              </div>
            )}

            <div className="settings-dual-grid" style={{ marginBottom: 10 }}>
              <div className="form-group" style={{ gap: 4 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Chọn giọng</label>
                <select
                  className="form-input"
                  value={settings.kokoroVoice || DEFAULT_KOKORO_VOICE}
                  onChange={(e) => {
                    handleChange('kokoroVoice', e.target.value);
                    handleChange('useLocalKokoroTTS', true);
                  }}
                  style={{ fontSize: 13, padding: '7px 10px' }}
                >
                  {KOKORO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>{v.label}</option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ gap: 4 }}>
                <label className="form-label" style={{ fontSize: 12 }}>Tốc độ</label>
                <select
                  className="form-input"
                  value={settings.speechRate || '0%'}
                  onChange={(e) => handleChange('speechRate', e.target.value)}
                  style={{ fontSize: 13, padding: '7px 10px' }}
                >
                  <option value="-20%">0.8x (Chậm)</option>
                  <option value="-10%">0.9x</option>
                  <option value="0%">1.0x (Chuẩn)</option>
                  <option value="+10%">1.1x</option>
                  <option value="+20%">1.2x (Nhanh)</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8, gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 12, padding: '6px 14px' }}
                onClick={handleTestKokoroVoice}
                disabled={isTestingAudio}
              >
                <span>{isTestingAudio ? 'Đang phát...' : '▶ Nghe thử'}</span>
              </button>
            </div>

            {/* Cache stats */}
            <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 6, background: 'var(--bg-secondary)', fontSize: 11, color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>📦 Đã tải: <strong style={{ color: 'var(--text-primary)' }}>{audioStats.count} từ</strong> (~{Math.round((audioStats.estimatedBytes || 0) / 1024 / 1024)} MB)</span>
              <span>🧠 Mô hình: ~{KOKORO_MODEL_SIZE_MB} MB</span>
            </div>

            {/* Separate clear buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 11, padding: '6px 8px' }}
                onClick={handleClearWordsOnly}
                disabled={isClearingCache || audioStats.count === 0}
                title="Chỉ xoá các từ đã tải, giữ lại mô hình AI"
              >
                <span>🗑 Xoá từ đã tải ({audioStats.count})</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 11, padding: '6px 8px' }}
                onClick={handleDeleteModelOnly}
                disabled={isClearingCache}
                title="Chỉ xoá mô hình AI, giữ lại các từ đã tải"
              >
                <span>🧠 Xoá mô hình AI</span>
              </button>
            </div>

            <div style={{ marginTop: 6 }}>
              <button
                type="button"
                className="btn btn-danger"
                style={{ fontSize: 11, padding: '6px 12px', width: '100%' }}
                onClick={handleClearCache}
                disabled={isClearingCache}
                title="Xoá mô hình AI và toàn bộ từ đã tải"
              >
                <span>{isClearingCache ? 'Đang xoá...' : '🗑 Xoá tất cả (model + từ)'}</span>
              </button>
            </div>

            {cacheClearMsg && (
              <div style={{ fontSize: 12, padding: '6px 10px', borderRadius: 6, marginTop: 8, background: cacheClearMsg.startsWith('✅') ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)', color: cacheClearMsg.startsWith('✅') ? '#10b981' : '#ef4444' }}>
                {cacheClearMsg}
              </div>
            )}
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

          {/* 2b. Chế độ giọng đọc */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                3. Giọng đọc
              </h3>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(settings.useLocalKokoroTTS)}
                aria-label="Bật giọng đọc AI ngoại tuyến (Kokoro)"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = !settings.useLocalKokoroTTS;
                  handleChange('useLocalKokoroTTS', next);
                  if (next) {
                    kokoroClient.loadModel().catch(() => {});
                    toast('Đã bật giọng đọc AI ngoại tuyến (Kokoro)', { type: 'success' });
                  } else {
                    toast('Đã chuyển sang Azure TTS', { type: 'info' });
                  }
                }}
                onTouchStart={(e) => e.stopPropagation()}
                style={{
                  width: 46,
                  height: 26,
                  borderRadius: 13,
                  border: 'none',
                  cursor: 'pointer',
                  padding: 3,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: settings.useLocalKokoroTTS ? 'flex-end' : 'flex-start',
                  background: settings.useLocalKokoroTTS ? '#22c55e' : 'rgba(148, 163, 184, 0.35)',
                  flexShrink: 0,
                }}
              >
                <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff' }} />
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {settings.useLocalKokoroTTS
                ? '🟢 Đang dùng: Kokoro AI (ngoại tuyến, ~290MB, cần tải mô hình)'
                : '🔵 Đang dùng: Azure TTS (trực tuyến, en-GB-SoniaNeural)'}
            </div>
          </div>

          {/* 3. Xuất & Sao lưu */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              3. Xuất & Sao lưu
            </h3>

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

            {/* Xuất thư mục (CSV) */}
            <div className="form-group" style={{ marginBottom: 8, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
              <label className="form-label" style={{ fontSize: 12 }}>Chọn thư mục để xuất</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <select
                  className="form-input"
                  value={exportTargetFolderId || folders[0]?.id || ''}
                  onChange={(e) => setExportTargetFolderId(e.target.value)}
                  style={{ fontSize: 12, padding: '6px 8px', flex: '1 1 180px' }}
                  disabled={folders.length === 0}
                >
                  {folders.length === 0 ? (
                    <option value="">(Chưa có thư mục nào)</option>
                  ) : (
                    folders.map((f) => {
                      const count = (f.setIds || []).filter((id) => sets.some((s) => s.id === id)).length;
                      return (
                        <option key={f.id} value={f.id}>
                          📁 {f.name} ({count} học phần)
                        </option>
                      );
                    })
                  )}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '7px 12px', whiteSpace: 'nowrap', flex: '0 0 auto' }}
                  onClick={handleExportFolderCSV}
                  disabled={folders.length === 0}
                  title="Xuất toàn bộ học phần trong thư mục ra 1 file CSV"
                >
                  <span style={{ fontWeight: 600, fontSize: 12 }}>Xuất thư mục (CSV)</span>
                </button>
              </div>
            </div>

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

          {/* 4. Cẩm nang phím tắt */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', marginTop: 10 }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>⌨</span> 4. Cẩm nang phím tắt
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px 16px', fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Lật thẻ</span>
                <span><kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>Space</kbd></span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Chưa thuộc</span>
                <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  <kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>1</kbd>
                  <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>hoặc</span>
                  <kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>←</kbd>
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Thuộc</span>
                <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  <kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>2</kbd>
                  <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>hoặc</span>
                  <kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>→</kbd>
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Hoàn tác</span>
                <span><kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>Ctrl+Z</kbd></span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Nghe phát âm từ</span>
                <span><kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>S</kbd></span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Nghe câu ví dụ</span>
                <span><kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>E</kbd></span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Đánh dấu sao</span>
                <span><kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>X</kbd></span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--border-color)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Toàn màn hình</span>
                <span><kbd className="kbd" style={{ padding: '2px 6px', fontSize: 11, background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 4 }}>F</kbd></span>
              </div>
            </div>
          </div>

          {/* 5. Nhắc học mỗi ngày */}
          <div className="push-mobile-only" style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                  🔔 5. Nhắc học mỗi ngày
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Tới giờ học, app tự nhắc trên điện thoại.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pushStatus === 'granted'}
                aria-label="Bật nhắc học"
                onClick={(e) => { e.stopPropagation(); handleEnablePush(); }}
                onTouchStart={(e) => e.stopPropagation()}
                disabled={isPushSubscribing}
                style={{
                  flexShrink: 0,
                  width: 46,
                  height: 26,
                  borderRadius: 13,
                  border: 'none',
                  cursor: 'pointer',
                  padding: 3,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: pushStatus === 'granted' ? 'flex-end' : 'flex-start',
                  background: pushStatus === 'granted' ? '#22c55e' : 'rgba(148,163,184,0.35)',
                  opacity: isPushSubscribing ? 0.6 : 1,
                }}
              >
                <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff' }} />
              </button>
            </div>

            {pushMsg && (
              <div style={{ fontSize: 12, padding: '6px 10px', borderRadius: 6, marginTop: 8, background: 'rgba(66, 85, 255, 0.12)', color: '#7282ff' }}>
                {pushMsg}
              </div>
            )}

            {pushStatus === 'granted' && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      ⏰ Giờ nhắc học <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-secondary)' }}>(24 giờ)</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      Đang nhắc lúc <strong style={{ color: 'var(--text-primary)' }}>{reminderTimes.join(', ')}</strong> mỗi ngày
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'rgba(66, 85, 255, 0.12)', color: '#7282ff', flexShrink: 0 }}>
                    {reminderTimes.length}/{MAX_CUSTOM_REMINDERS} giờ
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {reminderTimes.map((slotTime, idx) => (
                    <div
                      key={`${idx}-${slotTime}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '6px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-secondary)',
                        border: '1px solid var(--border-color)',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                        Giờ nhắc {idx + 1} <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-secondary)' }}>• {getDaypartLabel(slotTime)}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="time"
                          value={slotTime}
                          aria-label={`Giờ nhắc riêng ${idx + 1}`}
                          onChange={(e) => handleSlotTimeChange(idx, e.target.value)}
                          onBlur={handleSlotBlur}
                          style={{
                            width: '106px',
                            padding: '4px 6px',
                            fontSize: '13px',
                            fontWeight: 600,
                            borderRadius: 'var(--radius-sm)',
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border-color)',
                            textAlign: 'center',
                          }}
                        />
                        {reminderTimes.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            onClick={() => handleRemoveReminderSlot(idx)}
                            title="Xóa khung giờ này"
                            aria-label={`Xóa giờ nhắc riêng ${idx + 1}`}
                            style={{ width: 26, height: 26, padding: 0, fontSize: 13, color: 'var(--text-secondary)' }}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {reminderTimes.length < MAX_CUSTOM_REMINDERS ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleAddReminderSlot}
                    style={{
                      width: '100%',
                      marginTop: 8,
                      padding: '7px 10px',
                      fontSize: 12,
                      fontWeight: 700,
                      borderStyle: 'dashed',
                    }}
                  >
                    + Thêm giờ nhắc (+{reminderTimes.length}/{MAX_CUSTOM_REMINDERS})
                  </button>
                ) : (
                  <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-secondary)', textAlign: 'center' }}>
                    Đã đạt tối đa {MAX_CUSTOM_REMINDERS} khung giờ riêng.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ padding: '12px 20px' }}>
          <button className="btn btn-ghost" onClick={handleModalClose}>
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
