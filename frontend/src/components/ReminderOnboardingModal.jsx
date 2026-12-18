import React, { useState, useEffect } from 'react';
import { X, Bell, Clock, Share } from 'lucide-react';
import CustomTimePickerModal from './CustomTimePickerModal';
import {
  requestAndSubscribePush,
  needsPwaInstallGuide,
} from '../services/pushNotification';
import { updateUserReminderTime } from '../services/api';
import { getAuthToken } from '../services/auth';
import { useModalGuards } from '../hooks/useModalGuards';

// Wizard 3 bước gọn: cài app (chỉ khi mở trong tab Safari) -> bật nhắc học -> chọn giờ.
// Chỉ hiện sau đăng nhập, 1 lần duy nhất mỗi account (flag ở App.jsx).
export default function ReminderOnboardingModal({ isOpen, onDone }) {
  const SYSTEM_FIXED_REMINDER_TIMES = ['07:59', '12:29', '20:29'];
  const MAX_SLOTS = 3;
  const [step, setStep] = useState('enable');
  const [isWorking, setIsWorking] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [reminderTimes, setReminderTimes] = useState(['21:00']);
  const [pickingSlotIndex, setPickingSlotIndex] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setStep(needsPwaInstallGuide() ? 'install' : 'enable');
      setErrMsg('');
      setIsWorking(false);
      try {
        const user = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
        if (Array.isArray(user.reminder_times) && user.reminder_times.length > 0) {
          const valid = user.reminder_times.filter((t) => !SYSTEM_FIXED_REMINDER_TIMES.includes(t));
          setReminderTimes(valid.length > 0 ? valid.slice(0, MAX_SLOTS) : ['21:00']);
        } else if (user.reminder_time) {
          const valid = String(user.reminder_time).split(',').map((s) => s.trim()).filter((t) => Boolean(t) && !SYSTEM_FIXED_REMINDER_TIMES.includes(t));
          setReminderTimes(valid.length > 0 ? valid.slice(0, MAX_SLOTS) : ['21:00']);
        }
      } catch {}
    }
  }, [isOpen]);

  useModalGuards(isOpen, onDone);

  if (!isOpen) return null;

  const handleEnable = async () => {
    setIsWorking(true);
    setErrMsg('');
    try {
      await requestAndSubscribePush();
      setStep('time');
    } catch (err) {
      setErrMsg(err.message || 'Không bật được thông báo.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleSlotChange = (index, val) => {
    if (!val) return;
    setErrMsg('');
    if (SYSTEM_FIXED_REMINDER_TIMES.includes(val)) {
      setErrMsg(`Khung giờ ${val} đã là giờ mặc định cố định của hệ thống (${SYSTEM_FIXED_REMINDER_TIMES.join(', ')}). Vui lòng chọn giờ riêng khác.`);
      return;
    }
    if (reminderTimes.some((t, i) => i !== index && t === val)) {
      setErrMsg(`Khung giờ ${val} đã được chọn.`);
      return;
    }
    setReminderTimes((prev) => prev.map((t, i) => (i === index ? val : t)));
  };

  const handleCustomTimeSave = (newTime) => {
    if (pickingSlotIndex === null || !newTime) return;
    handleSlotChange(pickingSlotIndex, newTime);
    setPickingSlotIndex(null);
  };

  const handleAddSlot = () => {
    if (reminderTimes.length >= MAX_SLOTS) return;
    const defaults = ['09:00', '15:00', '21:00', '06:30', '18:00', '22:00'];
    const pick = defaults.find((d) => !reminderTimes.includes(d) && !SYSTEM_FIXED_REMINDER_TIMES.includes(d)) || '15:00';
    setReminderTimes((prev) => [...prev, pick].slice(0, MAX_SLOTS));
  };

  const handleRemoveSlot = (index) => {
    if (reminderTimes.length <= 1) return;
    setReminderTimes((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveTime = async () => {
    setIsWorking(true);
    setErrMsg('');
    try {
      let savedList = reminderTimes;
      const token = getAuthToken();
      if (token) {
        try {
          const res = await updateUserReminderTime(reminderTimes);
          if (Array.isArray(res?.reminder_times) && res.reminder_times.length > 0) {
            savedList = res.reminder_times;
          }
        } catch (e) {
          console.warn('Sync reminder time to server failed, saving locally:', e);
        }
      }
      try {
        const u = JSON.parse(localStorage.getItem('quizfast_user_v1') || '{}');
        u.reminder_time = savedList[0];
        u.reminder_times = savedList;
        localStorage.setItem('quizfast_user_v1', JSON.stringify(u));
      } catch {}
      if (onDone) onDone();
    } catch (err) {
      setErrMsg(err.message || 'Không lưu được giờ nhắc học. Vui lòng thử lại.');
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onDone} style={{ zIndex: 1400 }}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, textAlign: 'center', padding: '28px 22px 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -12, marginRight: -8 }}>
          <button className="btn btn-icon btn-ghost" onClick={onDone} aria-label="Đóng" style={{ color: 'var(--text-secondary)' }}>
            <X size={18} />
          </button>
        </div>

        <img
          src="/icon-192.png"
          alt="QuizFast"
          style={{ width: 64, height: 64, borderRadius: '50%', margin: '0 auto 12px', display: 'block' }}
        />

        {step === 'install' && (
          <>
            <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 12px 0' }}>
              Thêm app vào màn hình chính
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '0 0 12px 0' }}>
              {[
                { n: '1', text: <>Bấm nút <Share size={13} style={{ verticalAlign: -2 }} /> <strong>Chia sẻ</strong> ở thanh Safari</> },
                { n: '2', text: <>Chọn <strong>Thêm vào màn hình chính</strong></> },
                { n: '3', text: <>Mở app từ <strong>icon ngoài màn hình chính</strong></> },
              ].map((s) => (
                <div key={s.n} style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 10, padding: '9px 12px', fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.45 }}>
                  <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: '50%', background: 'var(--accent-blue)', color: '#fff', fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {s.n}
                  </span>
                  <span>{s.text}</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', textAlign: 'left', background: 'rgba(234,179,8,0.12)', border: '1px solid rgba(234,179,8,0.35)', borderRadius: 10, padding: '9px 12px', fontSize: 12, color: '#eab308', lineHeight: 1.5, margin: '0 0 16px 0' }}>
              <span style={{ flexShrink: 0 }}>⚠️</span>
              <span>Chỉ khi mở từ icon ngoài màn hình chính mới nhận được thông báo.</span>
            </div>
            <button type="button" className="btn btn-secondary" onClick={onDone} style={{ width: '100%', padding: '11px', fontSize: 14, fontWeight: 700 }}>
              Để sau
            </button>
          </>
        )}

        {step === 'enable' && (
          <>
            <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 8px 0' }}>
              Bật nhắc học mỗi ngày?
            </h2>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px 0', lineHeight: 1.5 }}>
              Tới giờ, app nhắc bạn ôn vài phút là nhớ lâu.
            </p>
            {errMsg && (
              <p style={{ fontSize: 12, color: '#ef4444', margin: '0 0 12px 0' }}>{errMsg}</p>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleEnable}
              disabled={isWorking}
              style={{ width: '100%', padding: '12px', fontSize: 15, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
            >
              <Bell size={17} />
              <span>{isWorking ? 'Đang bật...' : 'Bật nhắc học'}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onDone}
              style={{ width: '100%', minHeight: 44, padding: '10px', fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}
            >
              Để sau
            </button>
          </>
        )}

        {step === 'time' && (
          <>
            <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 8px 0' }}>
              Mấy giờ nhắc bạn học?
            </h2>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 12px 0', lineHeight: 1.4 }}>
              Chọn tối đa {MAX_SLOTS} khung giờ nhắc học phù hợp với lịch sinh hoạt của bạn.
            </p>
            {errMsg && (
              <p style={{ fontSize: 12, color: '#ef4444', margin: '0 0 10px 0' }}>{errMsg}</p>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              {reminderTimes.map((tVal, idx) => (
                <div key={`${idx}-${tVal}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  <Clock size={17} color="#7282ff" />
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', minWidth: 46 }}>
                    Lần {idx + 1}:
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickingSlotIndex(idx)}
                    aria-label={`Giờ nhắc ${idx + 1}: ${tVal}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '8px 16px',
                      fontSize: 16,
                      fontWeight: 700,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-color)',
                      cursor: 'pointer',
                      minWidth: '100px',
                    }}
                  >
                    {tVal}
                  </button>
                  {reminderTimes.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      onClick={() => handleRemoveSlot(idx)}
                      aria-label={`Xóa giờ nhắc ${idx + 1}`}
                      style={{ minWidth: 40, minHeight: 40, width: 40, height: 40, padding: 0 }}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {reminderTimes.length < MAX_SLOTS && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleAddSlot}
                style={{ width: '100%', padding: '8px', fontSize: 12, fontWeight: 700, marginBottom: 12, borderStyle: 'dashed' }}
              >
                + Thêm giờ nhắc ({reminderTimes.length}/{MAX_SLOTS})
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSaveTime}
              disabled={isWorking}
              style={{ width: '100%', padding: '12px', fontSize: 15, fontWeight: 800 }}
            >
              {isWorking ? 'Đang lưu...' : 'Xong, vào học! 🚀'}
            </button>
          </>
        )}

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
    </div>
  );
}
