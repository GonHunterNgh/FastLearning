import React, { useState, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { getAppSettings, saveAppSettings } from '../services/storage';
import { playAudio, stopAudio, updateUserReminderTime } from '../services/api';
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
import { useConfirm } from './ConfirmProvider';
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
  const [isTestingAudio, setIsTestingAudio] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const kokoroAudioRef = useRef(null);
  const previewAudioRef = kokoroAudioRef;
  const kokoroUrlRef = useRef(null);
  const isTogglingKokoroRef = useRef(false);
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
      if (pushStatus === 'granted') {
        ensurePushSubscription(currentUser?.id).catch((err) => console.warn(err));
      }
      setPushMsg(`✅ Đã lưu giờ nhắc học: ${val}`);
    } catch (err) {
      console.warn('Could not sync reminder time:', err);
    }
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
  const [kokoroStats, setKokoroStats] = useState(null);
  const kokoroPercent = typeof kokoroState.progress?.progress === 'number' && Number.isFinite(kokoroState.progress.progress)
    ? Math.min(100, Math.max(0, Math.round(kokoroState.progress.progress)))
    : 0;

  useEffect(() => {
    const unsub = kokoroClient.subscribe(setKokoroState);
    return unsub;
  }, []);

  useEffect(() => {
    if (isOpen) {
      kokoroClient.getStats().then(setKokoroStats).catch(() => {});
    }
  }, [isOpen]);

  const { confirmDialog } = useConfirm();

  const handleToggleKokoro = async () => {
    if (isTogglingKokoroRef.current) return;
    isTogglingKokoroRef.current = true;
    try {
      const nextVal = !settings.useLocalKokoroTTS;
      if (nextVal) {
        if (kokoroState.status !== 'ready') {
          const hasConfirmed = kokoroClient.hasConfirmedModelDownload();
          if (!hasConfirmed) {
            const isMetered = kokoroClient.isDataSaverOrMetered();
            const confirmed = await confirmDialog({
              title: `Tải gói mô hình AI (~${KOKORO_MODEL_SIZE_MB} MB)?`,
              message: `Để sử dụng giọng đọc tự nhiên ngoại tuyến chuẩn phòng thu, thiết bị sẽ tải gói mô hình AI (~${KOKORO_MODEL_SIZE_MB} MB). ${isMetered ? 'Bạn đang kết nối mạng di động, nên chuyển sang Wi-Fi để tiết kiệm dung lượng.' : 'Bạn nên kết nối Wi-Fi ổn định trong khi tải.'}`,
              confirmText: 'Tải mô hình ngay',
              cancelText: 'Hủy',
              confirmVariant: 'primary',
            });
            if (!confirmed) return;
            kokoroClient.setModelDownloadConfirmed(true);
          }

          handleChange('useLocalKokoroTTS', true);
          kokoroClient.loadModel().catch((err) => {
            toast('Tải mô hình thất bại: ' + (err?.message || String(err)), { type: 'error' });
          });
          return;
        }
      }
      handleChange('useLocalKokoroTTS', nextVal);
    } finally {
      isTogglingKokoroRef.current = false;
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
    stopAllTestingAudio();
    onClose();
  };

  useEffect(() => {
    return () => {
      stopAllTestingAudio();
    };
  }, [isOpen]);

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

  const handleClearKokoroCache = async () => {
    try {
      await kokoroClient.clearCache();
      const stats = await kokoroClient.getStats();
      setKokoroStats(stats);
      toast('Đã dọn sạch bộ nhớ đệm âm thanh offline', { type: 'success' });
    } catch {
      toast('Không thể dọn bộ nhớ đệm', { type: 'error' });
    }
  };

  const handleDeleteKokoroModel = async () => {
    const confirmed = await confirmDialog({
      title: 'Xóa gói mô hình AI?',
      message: `Gói mô hình AI (~${KOKORO_MODEL_SIZE_MB} MB) sẽ được xóa khỏi bộ nhớ trình duyệt để giải phóng dung lượng. Âm thanh các từ bạn đã học vẫn được giữ nguyên vẹn.`,
      confirmText: 'Xóa mô hình',
      confirmVariant: 'danger',
    });
    if (!confirmed) return;
    try {
      await kokoroClient.deleteModelCache();
      handleChange('useLocalKokoroTTS', false);
      toast('Đã xóa mô hình AI và tắt giọng đọc tự nhiên', { type: 'success' });
    } catch {
      toast('Không thể xóa mô hình', { type: 'error' });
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
      audioEngine.onVoiceChange(settings.speechVoice);
    }
    if (onSaveSettings) {
      onSaveSettings(settings);
    }
    setSavedSuccess(true);
    setTimeout(() => {
      handleModalClose();
    }, 600);
  };

  const handleTestVoice = async () => {
    stopAllTestingAudio();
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
          {/* 1. Âm thanh */}
          <div style={{ background: 'var(--bg-primary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              1. Âm thanh
            </h3>

            {/* Toggle Chế độ Giọng Đọc AI Tự Nhiên */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 12px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-sm, 6px)',
              marginBottom: 12,
              border: settings.useLocalKokoroTTS ? '1px solid #3b82f6' : '1px solid var(--border-color)'
            }}>
              <div style={{ flex: 1, paddingRight: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>⚡ Giọng Đọc AI Tự Nhiên (Ngoại Tuyến)</span>
                  <span style={{ fontSize: 10, background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>
                    Tải 1 lần dùng mãi
                  </span>
                  {settings.useLocalKokoroTTS && (
                    <span style={{ fontSize: 10, background: '#22c55e', color: '#fff', padding: '1px 6px', borderRadius: 10, fontWeight: 700 }}>BẬT</span>
                  )}
                  {settings.useLocalKokoroTTS && kokoroState.status === 'ready' && (
                    <span
                      className="badge-kokoro-ready"
                      style={{
                        fontSize: 10,
                        background: '#10b981',
                        color: '#fff',
                        padding: '1px 8px',
                        borderRadius: 10,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      ✓ Đã sẵn sàng ngoại tuyến
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary, #939bb4)', marginTop: 2 }}>
                  Xử lý trực tiếp trên thiết bị, không cần mạng, hoàn toàn riêng tư. Lần đầu cần tải gói dữ liệu giọng đọc (khuyên dùng Wi-Fi).
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(settings.useLocalKokoroTTS)}
                aria-label="Bật giọng Đọc AI Ngoại Tuyến"
                onClick={handleToggleKokoro}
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
                  justifyContent: settings.useLocalKokoroTTS ? 'flex-end' : 'flex-start',
                  background: settings.useLocalKokoroTTS ? '#22c55e' : 'rgba(148,163,184,0.35)',
                  transition: 'background 0.2s',
                }}
              >
                <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff' }} />
              </button>
            </div>

            {settings.useLocalKokoroTTS ? (
              <div>
                {/* Visual progress bar when loading model */}
                {kokoroState.status === 'loading' && (
                  <div
                    className="kokoro-progress-card"
                    style={{
                      background: 'rgba(59, 130, 246, 0.08)',
                      border: '1px solid rgba(59, 130, 246, 0.3)',
                      borderRadius: 'var(--radius-sm, 6px)',
                      padding: '10px 12px',
                      marginBottom: 12,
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
                        {kokoroState.progress?.loaded && kokoroState.progress?.total
                          ? `${(kokoroState.progress.loaded / (1024 * 1024)).toFixed(1)} / ${(kokoroState.progress.total / (1024 * 1024)).toFixed(1)} MB`
                          : `~${KOKORO_MODEL_SIZE_MB} MB`}
                      </span>
                    </div>
                    <div
                      style={{
                        width: '100%',
                        height: 8,
                        background: 'rgba(148, 163, 184, 0.25)',
                        borderRadius: 4,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${kokoroPercent}%`,
                          height: '100%',
                          background: 'linear-gradient(90deg, #3b82f6, #10b981)',
                          borderRadius: 4,
                          transition: 'width 0.25s ease',
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="settings-dual-grid" style={{ marginBottom: 10 }}>
                  <div className="form-group" style={{ gap: 4 }}>
                    <label className="form-label" style={{ fontSize: 12 }}>Chọn giọng đọc AI</label>
                    <select
                      className="form-input"
                      value={settings.kokoroVoice || DEFAULT_KOKORO_VOICE}
                      onChange={(e) => handleChange('kokoroVoice', e.target.value)}
                      style={{ fontSize: 13, padding: '6px 10px' }}
                    >
                      {KOKORO_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>{v.label}</option>
                      ))}
                    </select>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary, #939bb4)', marginTop: 4 }}>
                      {kokoroState.status === 'loading' ? (
                        '⏳ Đang thiết lập gói giọng đọc AI (lần đầu)...'
                      ) : kokoroState.status === 'ready' ? (
                        <span style={{ color: '#10b981', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
                          Đã sẵn sàng ngoại tuyến
                        </span>
                      ) : (
                        '✨ Âm thanh tự nhiên chuẩn phòng thu, hoạt động ngoại tuyến.'
                      )}
                    </div>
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

                {kokoroClient.isDataSaverOrMetered() && kokoroState.status !== 'ready' && (
                  <div style={{ fontSize: 11, padding: '6px 10px', borderRadius: 6, marginBottom: 8, background: 'rgba(245, 158, 11, 0.12)', color: '#f59e0b', border: '1px solid rgba(245, 158, 11, 0.25)' }}>
                    📶 Đang dùng mạng di động: Tạm dừng tải gói dữ liệu giọng đọc trong nền để tiết kiệm dung lượng. Bật Wi-Fi hoặc dùng bình thường khi cần.
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--border-color)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    💾 Đã lưu: <strong>{kokoroStats?.count || 0}</strong> từ (~{Math.round((kokoroStats?.estimatedBytes || 0) / 1024)} KB)
                    {kokoroStats?.isPersisted ? ' • Trường tồn' : ''}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {(kokoroStats?.count || 0) > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ fontSize: 11, padding: '4px 8px', color: '#ef4444' }}
                        onClick={handleClearKokoroCache}
                        title="Xóa âm thanh các từ đã lưu ngoại tuyến trong máy"
                      >
                        Dọn cache
                      </button>
                    )}
                    {(kokoroState.status === 'ready' || kokoroClient.hasConfirmedModelDownload()) && kokoroState.status !== 'loading' && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ fontSize: 11, padding: '4px 8px', color: '#f59e0b' }}
                        onClick={handleDeleteKokoroModel}
                        title="Xóa file mô hình AI ngoại tuyến để giải phóng ~290MB bộ nhớ máy"
                      >
                        Xóa model
                      </button>
                    )}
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
                </div>
              </div>
            ) : (
              <div>
                <div className="settings-dual-grid" style={{ marginBottom: 10 }}>
                  <div className="form-group" style={{ gap: 4 }}>
                    <label className="form-label" style={{ fontSize: 12 }}>Giọng đọc đám mây (Azure)</label>
                    <div
                      className="form-input"
                      style={{
                        fontSize: 13,
                        padding: '6px 10px',
                        background: 'var(--bg-secondary)',
                        color: 'var(--text-primary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        cursor: 'default',
                        userSelect: 'none',
                      }}
                    >
                      <span style={{ fontWeight: 600 }}>Azure Nữ Anh (Chuẩn RP)</span>
                      <span style={{ fontSize: 10, background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>Mặc định</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary, #939bb4)', marginTop: 4 }}>
                      ✨ Giọng đọc đám mây chuẩn phòng thu bản xứ Anh - Anh (RP)
                    </div>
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
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      ⏰ Giờ nhắc <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-secondary)' }}>(24 giờ)</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      Đang nhắc lúc <strong style={{ color: 'var(--text-primary)' }}>{reminderTime}</strong> mỗi ngày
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
