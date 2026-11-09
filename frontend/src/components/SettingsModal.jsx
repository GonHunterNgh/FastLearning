import React, { useState, useEffect, useRef } from 'react';
import { X, Download, Smartphone, ArrowRightLeft, Trash2, UserCheck, ShieldAlert, Sparkles, RefreshCw, HardDrive, Clock } from 'lucide-react';
import CustomTimePickerModal from './CustomTimePickerModal';
import LegacyAccountMigrationModal from './LegacyAccountMigrationModal';
import { deleteCurrentAccount, fetchUserData } from '../services/auth';
import { useConfirm } from './ConfirmProvider';
import { getAppSettings, saveAppSettings, saveSets, saveFolders, SPEED_OPTIONS } from '../services/storage';
import { stopAudio, playAudio, updateUserReminderTime } from '../services/api';
import {
  KOKORO_VOICES,
  DEFAULT_KOKORO_VOICE,
  KOKORO_EMOTIONS,
  DEFAULT_KOKORO_EMOTION,
  kokoroClient,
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
  isRunningAsInstalledApp,
  isIOSDevice,
} from '../services/pushNotification';
import { promptInstall, detectInAppBrowser, subscribeInstallState } from '../services/installPrompt';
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
  const [pickingSlotIndex, setPickingSlotIndex] = useState(null);
  const reminderTime = reminderTimes[0] || '21:00';
  const reminderSyncTimerRef = useRef(null);
  const latestReminderTimesRef = useRef(reminderTimes);
  useEffect(() => {
    latestReminderTimesRef.current = reminderTimes;
  }, [reminderTimes]);
  const [isAppInstalled, setIsAppInstalled] = useState(() => isRunningAsInstalledApp());
  const [installGuideType, setInstallGuideType] = useState(null); // 'android' | 'ios' | 'inapp' | null
  const [isMigrationOpen, setIsMigrationOpen] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const { confirmDialog, promptDialog } = useConfirm();

  const handleForceFetchCloud = async () => {
    setIsRefreshingCloud(true);
    try {
      localStorage.removeItem('quizfast_sync_etag');
      const cloudData = await fetchUserData();
      if (cloudData && Array.isArray(cloudData.sets)) {
        if (cloudData.sets.length > 0) {
          saveSets(cloudData.sets, currentUser?.id);
          if (Array.isArray(cloudData.folders)) {
            saveFolders(cloudData.folders, currentUser?.id);
          }
          toast(`Đã tìm thấy và tải về ${cloudData.sets.length} học phần từ máy chủ!`, { type: 'success' });
          setTimeout(() => window.location.reload(), 500);
        } else {
          toast('Tài khoản này hiện có 0 học phần được lưu trên máy chủ đám mây.', { type: 'info' });
        }
      } else {
        toast('Không tìm thấy dữ liệu trên máy chủ đám mây.', { type: 'info' });
      }
    } catch (e) {
      toast('Lỗi kết nối máy chủ đám mây: ' + (e.message || ''), { type: 'error' });
    } finally {
      setIsRefreshingCloud(false);
    }
  };

  const handleDeleteAccount = async () => {
    const confirmed = await confirmDialog({
      title: 'Xóa tài khoản cá nhân',
      message: 'CẢNH BÁO: Bạn có chắc chắn muốn xóa vĩnh viễn tài khoản và toàn bộ dữ liệu cá nhân theo Nghị định 13/2023/NĐ-CP? Hành động này không thể hoàn tác!',
      confirmLabel: 'Tôi muốn xóa',
      cancelLabel: 'Giữ lại tài khoản',
      danger: true,
    });
    if (!confirmed) return;

    const secondConfirm = await promptDialog({
      title: 'Xác nhận lần cuối',
      message: 'Vui lòng nhập chữ "XOA" để xóa vĩnh viễn tài khoản:',
      placeholder: 'XOA',
      confirmLabel: 'Xóa vĩnh viễn',
      cancelLabel: 'Hủy bỏ',
    });
    if (secondConfirm !== 'XOA') {
      toast('Đã hủy thao tác xóa tài khoản.', { type: 'info' });
      return;
    }
    try {
      setIsDeletingAccount(true);
      await deleteCurrentAccount();
      toast('Đã xóa tài khoản và dữ liệu thành công.', { type: 'success' });
      window.location.reload();
    } catch (err) {
      toast(err.message || 'Lỗi khi xóa tài khoản', { type: 'error' });
    } finally {
      setIsDeletingAccount(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setSettings(getAppSettings());
      setSavedSuccess(false);
      setPushStatus(getNotificationPermissionState());
      setPushMsg('');
      setReminderTimes(parseStoredReminderTimes());
      setIsAppInstalled(isRunningAsInstalledApp());
      setInstallGuideType(null);
    }
  }, [isOpen]);

  useEffect(() => {
    const checkState = () => {
      setIsAppInstalled(isRunningAsInstalledApp());
    };
    const unsubscribe = subscribeInstallState(checkState);
    return () => unsubscribe();
  }, []);

  const handleInstallAppClick = async () => {
    if (detectInAppBrowser()) {
      setInstallGuideType('inapp');
      return;
    }
    if (isIOSDevice()) {
      setInstallGuideType('ios');
      return;
    }
    try {
      const res = await promptInstall(currentUser?.id);
      if (res?.outcome === 'accepted') {
        setIsAppInstalled(true);
        toast('🎉 Đã cài đặt QuizFast thành công!', { type: 'success' });
      } else if (res?.outcome === 'manual_guide') {
        setInstallGuideType('android');
      }
    } catch (err) {
      console.warn('Install error in SettingsModal:', err);
      setInstallGuideType('android');
    }
  };

  const syncReminderTimes = async (nextTimes) => {
    const cleaned = Array.from(new Set(nextTimes.map((t) => String(t).trim()).filter((t) => Boolean(t) && !SYSTEM_FIXED_REMINDER_TIMES.includes(t)))).slice(0, MAX_CUSTOM_REMINDERS);
    if (cleaned.length === 0) return;
    setReminderTimes(cleaned);
    latestReminderTimesRef.current = cleaned;
    handleChange('reminderTime', cleaned[0]);
    handleChange('reminderTimes', cleaned);
    try {
      const res = await updateUserReminderTime(cleaned);
      const savedList = Array.isArray(res?.reminder_times) && res.reminder_times.length > 0 ? res.reminder_times : cleaned;
      setReminderTimes(savedList);
      latestReminderTimesRef.current = savedList;
      try {
        const u = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
        u.reminder_time = savedList[0];
        u.reminder_times = savedList;
        localStorage.setItem('quizfast_user_v1', JSON.stringify(u));
      } catch {}
      if (pushStatus === 'granted') {
        ensurePushSubscription(currentUser?.id).catch((err) => console.warn(err));
      }
      setPushMsg(`✅ Đã lưu giờ nhắc học: ${savedList.join(', ')}`);
      toast(`✅ Đã lưu giờ nhắc học: ${savedList.join(', ')}`, { type: 'success' });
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
    const currentList = latestReminderTimesRef.current || reminderTimes;
    if (currentList.some((t, idx) => idx !== index && t === val)) {
      setPushMsg(`⚠️ Khung giờ ${val} đã có sẵn. Vui lòng chọn giờ khác.`);
      return;
    }
    setPushMsg('');
    const next = currentList.map((t, idx) => (idx === index ? val : t));
    setReminderTimes(next);
    latestReminderTimesRef.current = next;

    // Tự động debounced sync 600ms chống mất dữ liệu khi iOS Safari không bắn blur
    if (reminderSyncTimerRef.current) {
      clearTimeout(reminderSyncTimerRef.current);
    }
    reminderSyncTimerRef.current = setTimeout(() => {
      reminderSyncTimerRef.current = null;
      syncReminderTimes(latestReminderTimesRef.current);
    }, 600);
  };

  const handleSlotBlur = async () => {
    if (reminderSyncTimerRef.current) {
      clearTimeout(reminderSyncTimerRef.current);
      reminderSyncTimerRef.current = null;
    }
    await syncReminderTimes(latestReminderTimesRef.current || reminderTimes);
  };

  const handleCustomTimeSave = async (newTime) => {
    if (pickingSlotIndex === null || !newTime) return;
    const currentList = latestReminderTimesRef.current || reminderTimes;
    const next = currentList.map((t, idx) => (idx === pickingSlotIndex ? newTime : t));
    setReminderTimes(next);
    latestReminderTimesRef.current = next;
    setPickingSlotIndex(null);
    await syncReminderTimes(next);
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
    if (reminderSyncTimerRef.current) {
      clearTimeout(reminderSyncTimerRef.current);
      reminderSyncTimerRef.current = null;
      syncReminderTimes(latestReminderTimesRef.current || reminderTimes).catch((err) => console.warn(err));
    }
    stopAllTestingAudio();
    onClose();
  };

  useEffect(() => {
    return () => {
      if (reminderSyncTimerRef.current) {
        clearTimeout(reminderSyncTimerRef.current);
        reminderSyncTimerRef.current = null;
      }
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
      setCacheClearMsg('✅ Đã xoá sạch bộ nhớ đệm thành công.');
      toast('Đã xoá bộ nhớ đệm thành công', { type: 'success' });
      await refreshStats();
    } catch (err) {
      setCacheClearMsg('❌ Lỗi khi xoá bộ nhớ đệm: ' + (err.message || String(err)));
    } finally {
      setIsClearingCache(false);
    }
  };

  const handleTestKokoroVoice = async () => {
    if (isTestingAudio) return;
    stopAllTestingAudio();
    // Prime audio ĐỒNG BỘ ngay trong cử chỉ chạm để mở khóa iOS Safari trước mọi lệnh await,
    // nếu không audio.play() sau synthesize/fetch sẽ bị NotAllowedError.
    try { audioEngine.prewarm(); } catch (_) {}
    setIsTestingAudio(true);

    const voice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    const emotion = settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
    const rate = settings.speechRate || '0%';
    const testText = emotion === 'energetic'
      ? "Welcome to QuizFast! Let's practice English!"
      : "Welcome to QuizFast! Let's practice English.";

    // Cổng an toàn: Kokoro chưa ready hoặc sinh lỗi -> 100% phát Azure server TTS (Sonia).
    let azureStarted = false;
    const playAzure = async (showNotice) => {
      if (azureStarted) return;
      azureStarted = true;
      if (showNotice) {
        toast('Kokoro chưa sẵn sàng — đang phát bằng giọng Azure (Sonia).', { type: 'info', key: 'kokoro-preview-azure' });
      }
      try {
        await playAudio(testText, { forceAzure: true, voice: 'en-GB-SoniaNeural', rate });
      } catch (err) {
        if (err?.name !== 'AbortError') {
          toast('Không thể phát âm thanh nghe thử. Kiểm tra kết nối mạng.', { type: 'error', key: 'kokoro-preview' });
        }
      } finally {
        setIsTestingAudio(false);
      }
    };

    // Kokoro đã ready: thử sinh trực tiếp để nghe đúng giọng + sắc thái đã chọn.
    if (kokoroClient && kokoroClient.status === 'ready') {
      let url = null;
      try {
        const blob = await kokoroClient.synthesize(testText, voice, rate, false, emotion);
        if (blob) {
          url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          kokoroAudioRef.current = audio;
          audio.onended = () => {
            setIsTestingAudio(false);
            if (url) URL.revokeObjectURL(url);
            kokoroAudioRef.current = null;
          };
          audio.onerror = () => {
            if (url) URL.revokeObjectURL(url);
            kokoroAudioRef.current = null;
            playAzure(false);
          };
          await audio.play();
          return;
        }
      } catch (err) {
        if (url) URL.revokeObjectURL(url);
        kokoroAudioRef.current = null;
        if (err?.name === 'AbortError') {
          setIsTestingAudio(false);
          return;
        }
        // synthesize ném lỗi -> rơi xuống Azure, không báo lỗi cho người dùng
      }
      await playAzure(false);
      return;
    }

    // Kokoro chưa ready (idle / loading / error) -> 100% Azure
    await playAzure(true);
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
            </div>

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
                  {SPEED_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-group" style={{ gap: 4, marginBottom: 10 }}>
              <label className="form-label" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Sắc thái phát âm (Emotion)</span>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 'normal' }}>
                  {KOKORO_EMOTIONS.find((e) => e.id === (settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION))?.description}
                </span>
              </label>
              <select
                className="form-input"
                value={settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION}
                onChange={(e) => handleChange('kokoroEmotion', e.target.value)}
                style={{ fontSize: 13, padding: '7px 10px' }}
              >
                {KOKORO_EMOTIONS.map((e) => (
                  <option key={e.id} value={e.id}>{e.label}</option>
                ))}
              </select>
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
              <span>📦 Dữ liệu đã lưu: <strong style={{ color: 'var(--text-primary)' }}>{audioStats.count} từ</strong></span>
            </div>

            {/* Clear cache button */}
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: 12, padding: '7px 12px', width: '100%' }}
                onClick={handleClearCache}
                disabled={isClearingCache}
              >
                <span>{isClearingCache ? 'Đang xoá...' : '🗑 Xoá bộ nhớ đệm'}</span>
              </button>
            </div>

            {cacheClearMsg && (
              <div style={{ fontSize: 12, padding: '6px 10px', borderRadius: 6, marginTop: 8, background: cacheClearMsg.startsWith('✅') ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)', color: cacheClearMsg.startsWith('✅') ? '#10b981' : '#ef4444' }}>
                {cacheClearMsg}
              </div>
            )}
          </div>

          {/* Cài đặt ứng dụng trên thiết bị (PWA) */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Smartphone size={16} style={{ color: '#4255ff', flexShrink: 0 }} />
                  <span>Cài đặt ứng dụng QuizFast</span>
                </div>
                <div style={{ fontSize: 11, color: isAppInstalled ? '#10b981' : 'var(--text-secondary)', marginTop: 2, lineHeight: 1.4 }}>
                  {isAppInstalled
                    ? '✓ Đang chạy trong ứng dụng QuizFast đã cài đặt.'
                    : 'Thêm app lên màn hình chính để học mượt hơn, truy cập nhanh 1 chạm và hỗ trợ phát âm chuẩn bản xứ.'}
                </div>
              </div>
              {!isAppInstalled && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleInstallAppClick}
                  style={{
                    padding: '8px 14px',
                    fontSize: 12,
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    borderRadius: 'var(--radius-sm, 8px)',
                    background: 'linear-gradient(135deg, #4255ff 0%, #5b46f6 100%)',
                    color: '#ffffff',
                    border: 'none',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(66, 85, 255, 0.35)',
                  }}
                  title="Cài đặt QuizFast lên thiết bị (PWA)"
                >
                  <Download size={14} />
                  <span>Cài đặt ngay</span>
                </button>
              )}
            </div>
          </div>

          {/* 2. Mặt thẻ hiển thị */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              2. Mặt thẻ hiển thị & Câu ví dụ
            </h3>

            <div className="form-group" style={{ gap: 4, marginBottom: 10 }}>
              <label className="form-label" style={{ fontSize: 11 }}>
                Mặt xuất hiện đầu tiên:
              </label>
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

            <div className="form-group" style={{ gap: 4 }}>
              <label className="form-label" style={{ fontSize: 11 }}>
                Vị trí hiển thị câu ví dụ (Example):
              </label>
              <select
                className="form-input"
                value={settings.examplePlacement || 'back_only'}
                onChange={(e) => handleChange('examplePlacement', e.target.value)}
                style={{ fontSize: 13, padding: '7px 10px' }}
              >
                <option value="back_only">Chỉ hiển thị ở mặt sau (Mặc định)</option>
                <option value="both">Hiển thị ở cả mặt trước & mặt sau</option>
              </select>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                Giúp mặt trước thoáng mắt, tập trung ghi nhớ từ vựng cốt lõi trước khi lật.
              </span>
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
                <span style={{ fontWeight: 600, fontSize: 12 }}>Xuất Excel (CSV)</span>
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

            {/* Đồng bộ / Chuyển dữ liệu từ tài khoản cũ (Dành riêng cho 2-3 bạn user cũ chuyển sang Google) */}
            <div style={{
              marginTop: 12,
              padding: '12px 14px',
              borderRadius: 'var(--radius-sm)',
              background: 'linear-gradient(135deg, rgba(66, 85, 255, 0.08) 0%, rgba(139, 92, 246, 0.08) 100%)',
              border: '1px solid rgba(66, 85, 255, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, color: '#4255ff' }}>
                  <ArrowRightLeft size={16} />
                  <span>Đồng bộ dữ liệu từ tài khoản cũ</span>
                </div>
                <span style={{ fontSize: 10, padding: '2px 6px', background: 'rgba(66, 85, 255, 0.15)', borderRadius: 4, color: '#4255ff', fontWeight: 600 }}>
                  Đồng bộ nick cũ
                </span>
              </div>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                Bạn từng có học phần, từ vựng hoặc thư mục ở nick cũ? Bấm nút bên dưới, gõ tên đăng nhập tài khoản cũ để chuyển toàn bộ dữ liệu sang nick Google này!
              </p>
              <button
                type="button"
                className="btn btn-primary"
                style={{
                  width: '100%',
                  padding: '9px 14px',
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  background: 'linear-gradient(135deg, #4255ff 0%, #6366f1 100%)',
                  boxShadow: '0 2px 8px rgba(66, 85, 255, 0.35)',
                }}
                onClick={() => setIsMigrationOpen(true)}
              >
                <HardDrive size={15} />
                <span>Khôi phục học phần từ máy này lên đám mây</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isRefreshingCloud}
                style={{
                  width: '100%',
                  padding: '8px 14px',
                  fontSize: 12.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  marginTop: 2,
                }}
                onClick={handleForceFetchCloud}
              >
                <RefreshCw size={14} className={isRefreshingCloud ? 'animate-spin' : ''} />
                <span>{isRefreshingCloud ? 'Đang kiểm tra đám mây...' : 'Kiểm tra & Tải lại dữ liệu từ đám mây'}</span>
              </button>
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
                        <button
                          type="button"
                          onClick={() => setPickingSlotIndex(idx)}
                          aria-label={`Giờ nhắc riêng ${idx + 1}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6,
                            minWidth: '106px',
                            padding: '6px 10px',
                            fontSize: '14px',
                            fontWeight: 700,
                            borderRadius: 'var(--radius-sm)',
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border-color)',
                            cursor: 'pointer',
                            textAlign: 'center',
                          }}
                        >
                          <Clock size={13} color="#7282ff" />
                          <span>{slotTime}</span>
                        </button>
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

          {/* 6. Tài khoản & Dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP) */}
          {currentUser && (
            <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)', marginTop: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <UserCheck size={16} color="var(--accent-blue)" />
                <span>6. Tài khoản & Dữ liệu cá nhân</span>
              </div>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', marginBottom: 10 }}>
                {currentUser.avatar_url ? (
                  <img
                    src={currentUser.avatar_url}
                    alt={currentUser.full_name || currentUser.username}
                    style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover' }}
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div style={{ width: 38, height: 38, borderRadius: '50%', background: '#4255ff', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>
                    {(currentUser.full_name || currentUser.username || 'U')[0].toUpperCase()}
                  </div>
                )}
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                    {currentUser.full_name || currentUser.username}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                    {currentUser.email || `@${currentUser.username}`} • Quyền: {currentUser.role === 'admin' ? 'Quản trị viên' : 'Học viên'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 4 }}>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  Bảo vệ dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP)
                </span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ color: '#ef4444', fontSize: 11, padding: '4px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  onClick={handleDeleteAccount}
                  disabled={isDeletingAccount}
                >
                  <Trash2 size={13} />
                  <span>{isDeletingAccount ? 'Đang xóa...' : 'Xóa tài khoản'}</span>
                </button>
              </div>
            </div>
          )}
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

      {/* Modal Hướng dẫn cài đặt PWA khi mở từ Settings */}
      {installGuideType && (
        <div
          className="install-guide-modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10060,
            background: 'rgba(0, 0, 0, 0.72)',
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setInstallGuideType(null)}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 440,
              background: '#0f172a',
              borderRadius: 20,
              border: '1px solid rgba(255, 255, 255, 0.15)',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.7)',
              color: '#ffffff',
              padding: 20,
            }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Hướng dẫn cài đặt ứng dụng"
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img src="/logo192.png" alt="QuizFast" width="32" height="32" style={{ borderRadius: 8, display: 'block' }} />
                <div>
                  <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#fff' }}>
                    {installGuideType === 'inapp'
                      ? 'Mở bằng trình duyệt ngoài'
                      : installGuideType === 'android'
                      ? 'Cài đặt trên Android'
                      : 'Cài đặt trên iPhone'}
                  </h4>
                  <p style={{ margin: '2px 0 0 0', fontSize: 11, color: '#94a3b8' }}>
                    Thêm vào Màn hình chính
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallGuideType(null)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 4 }}
                aria-label="Đóng hướng dẫn"
              >
                <X size={18} />
              </button>
            </div>

            {installGuideType === 'android' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, color: '#e2e8f0', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.06)', padding: '10px 12px', borderRadius: 10 }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: '#4255ff', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>1</span>
                  <div>Bấm biểu tượng menu <strong>3 chấm (⋮)</strong> ở góc trên bên phải trình duyệt Chrome</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.06)', padding: '10px 12px', borderRadius: 10 }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: '#4255ff', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>2</span>
                  <div>Chọn <strong>"Cài đặt ứng dụng"</strong> (hoặc "Thêm vào Màn hình chính")</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.06)', padding: '10px 12px', borderRadius: 10 }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: '#4255ff', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>3</span>
                  <div>Bấm <strong>"Cài đặt"</strong> trong hộp thoại xác nhận</div>
                </div>
              </div>
            )}

            {installGuideType === 'ios' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, color: '#e2e8f0', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.06)', padding: '10px 12px', borderRadius: 10 }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: '#4255ff', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>1</span>
                  <div>Bấm nút <strong>Chia sẻ (⎋)</strong> ở thanh công cụ dưới Safari</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.06)', padding: '10px 12px', borderRadius: 10 }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: '#4255ff', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>2</span>
                  <div>Cuộn xuống chọn <strong>"Thêm vào Màn hình chính" (⊞)</strong></div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.06)', padding: '10px 12px', borderRadius: 10 }}>
                  <span style={{ width: 22, height: 22, borderRadius: '50%', background: '#4255ff', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>3</span>
                  <div>Bấm <strong>"Thêm"</strong> ở góc trên bên phải để hoàn tất</div>
                </div>
              </div>
            )}

            {installGuideType === 'inapp' && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.25)', borderRadius: 10, padding: 12, fontSize: 13, color: '#fde68a', lineHeight: 1.45, marginBottom: 12 }}>
                  Bạn đang mở link bên trong ứng dụng (Zalo/Facebook/TikTok). Hãy sao chép liên kết và mở bằng <strong>Chrome</strong> hoặc <strong>Safari</strong> để cài đặt.
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '10px 14px', borderRadius: 10, fontWeight: 600, background: 'linear-gradient(135deg, #4255ff 0%, #5b46f6 100%)', color: '#fff', border: 'none', cursor: 'pointer' }}
                  onClick={() => {
                    if (navigator.clipboard?.writeText) {
                      navigator.clipboard.writeText(window.location.href);
                      toast('✓ Đã sao chép liên kết!', { type: 'success' });
                      setTimeout(() => setInstallGuideType(null), 1200);
                    }
                  }}
                >
                  Sao chép liên kết
                </button>
              </div>
            )}

            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%', padding: '9px 14px', borderRadius: 10, fontSize: 13, cursor: 'pointer' }}
              onClick={() => setInstallGuideType(null)}
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}

      {/* Modal đồng bộ tài khoản cũ sang Google */}
      <LegacyAccountMigrationModal
        isOpen={isMigrationOpen}
        onClose={() => setIsMigrationOpen(false)}
        currentUser={currentUser}
        onMigrationSuccess={() => {
          setIsMigrationOpen(false);
          try {
            localStorage.removeItem('quizfast_sync_etag');
          } catch {}
          window.location.reload();
        }}
      />

      {/* Modal chọn giờ nhắc riêng (In-App Custom Time Picker) */}
      {pickingSlotIndex !== null && (
        <CustomTimePickerModal
          isOpen={pickingSlotIndex !== null}
          initialTime={reminderTimes[pickingSlotIndex] || '21:00'}
          existingTimes={reminderTimes}
          onSave={handleCustomTimeSave}
          onClose={() => setPickingSlotIndex(null)}
        />
      )}
    </div>
  );
}
