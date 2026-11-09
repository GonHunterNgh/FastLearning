import React, { useState, useEffect, useRef } from 'react';
import { X, Clock, Check, ChevronUp, ChevronDown } from 'lucide-react';
import { useModalGuards } from '../hooks/useModalGuards';

const SYSTEM_FIXED = ['07:59', '12:29', '20:29'];

const PRESETS = [
  { label: '🌅 06:30', val: '06:30' },
  { label: '🌅 07:00', val: '07:00' },
  { label: '🍱 11:30', val: '11:30' },
  { label: '🌤️ 15:00', val: '15:00' },
  { label: '🌙 20:00', val: '20:00' },
  { label: '🌙 21:00', val: '21:00' },
  { label: '⭐ 21:30', val: '21:30' },
  { label: '⭐ 22:00', val: '22:00' },
];

const ITEM_HEIGHT = 40;
const LIST_HEIGHT = 160;

export default function CustomTimePickerModal({
  isOpen,
  initialTime = '21:00',
  onSave,
  onClose,
  existingTimes = [],
}) {
  const [hour, setHour] = useState(21);
  const [minute, setMinute] = useState(0);

  const hourListRef = useRef(null);
  const minListRef = useRef(null);

  useModalGuards(isOpen, onClose);

  const scrollToHour = (h, smooth = true) => {
    if (!hourListRef.current) return;
    const targetScroll = Math.max(0, h * ITEM_HEIGHT - (LIST_HEIGHT / 2) + (ITEM_HEIGHT / 2));
    if (smooth && hourListRef.current.scrollTo) {
      hourListRef.current.scrollTo({ top: targetScroll, behavior: 'smooth' });
    } else {
      hourListRef.current.scrollTop = targetScroll;
    }
  };

  const scrollToMin = (m, smooth = true) => {
    if (!minListRef.current) return;
    const targetScroll = Math.max(0, m * ITEM_HEIGHT - (LIST_HEIGHT / 2) + (ITEM_HEIGHT / 2));
    if (smooth && minListRef.current.scrollTo) {
      minListRef.current.scrollTo({ top: targetScroll, behavior: 'smooth' });
    } else {
      minListRef.current.scrollTop = targetScroll;
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const parts = String(initialTime || '21:00').split(':');
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const validH = !isNaN(h) && h >= 0 && h <= 23 ? h : 21;
    const validM = !isNaN(m) && m >= 0 && m <= 59 ? m : 0;
    setHour(validH);
    setMinute(validM);

    // Auto-scroll cột giờ & phút vào vị trí trung tâm không làm giật trang ngoài
    const timer = setTimeout(() => {
      scrollToHour(validH, false);
      scrollToMin(validM, false);
    }, 60);

    return () => clearTimeout(timer);
  }, [isOpen, initialTime]);

  if (!isOpen) return null;

  const pad = (n) => String(n).padStart(2, '0');
  const currentTimeStr = `${pad(hour)}:${pad(minute)}`;

  const isFixed = SYSTEM_FIXED.includes(currentTimeStr);
  const isDuplicate = existingTimes.includes(currentTimeStr) && currentTimeStr !== initialTime;

  let errorMsg = '';
  if (isFixed) {
    errorMsg = `Khung giờ ${currentTimeStr} là giờ cố định mặc định của hệ thống.`;
  } else if (isDuplicate) {
    errorMsg = `Khung giờ ${currentTimeStr} đã được đặt ở lượt khác.`;
  }

  const handleSelectPreset = (val) => {
    const parts = val.split(':');
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    setHour(h);
    setMinute(m);
    scrollToHour(h, true);
    scrollToMin(m, true);
  };

  const handleHourStep = (delta) => {
    const nextH = (hour + delta + 24) % 24;
    setHour(nextH);
    scrollToHour(nextH, true);
  };

  const handleMinStep = (delta) => {
    const nextM = (minute + delta + 60) % 60;
    setMinute(nextM);
    scrollToMin(nextM, true);
  };

  const handleSave = () => {
    if (isFixed || isDuplicate) return;
    onSave(currentTimeStr);
  };

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        zIndex: 1500,
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        className="modal-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '380px',
          background: 'var(--bg-primary, #1e1e2d)',
          borderRadius: '20px',
          border: '1px solid var(--border-color, rgba(255, 255, 255, 0.12))',
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.5)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          animation: 'slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px 12px',
            borderBottom: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Clock size={18} color="#7282ff" />
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              Chọn giờ nhắc học
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Đóng"
            style={{ width: 32, height: 32, padding: 0 }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Big Time Display */}
        <div style={{ textAlign: 'center', padding: '16px 20px 10px' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '8px 24px',
              borderRadius: '16px',
              background: 'var(--bg-secondary, rgba(255, 255, 255, 0.05))',
              border: '2px solid var(--accent-blue, #4255ff)',
            }}
          >
            <span style={{ fontSize: 36, fontWeight: 800, color: 'var(--text-primary)', minWidth: 48 }}>
              {pad(hour)}
            </span>
            <span style={{ fontSize: 32, fontWeight: 800, color: '#7282ff', lineHeight: 1 }}>:</span>
            <span style={{ fontSize: 36, fontWeight: 800, color: 'var(--text-primary)', minWidth: 48 }}>
              {pad(minute)}
            </span>
          </div>

          {errorMsg && (
            <div
              style={{
                fontSize: 12,
                color: '#ef4444',
                marginTop: 8,
                padding: '4px 8px',
                borderRadius: 6,
                background: 'rgba(239, 68, 68, 0.1)',
              }}
            >
              ⚠️ {errorMsg}
            </div>
          )}
        </div>

        {/* Quick Presets */}
        <div style={{ padding: '0 16px 12px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
            Gợi ý nhanh:
          </div>
          <div
            style={{
              display: 'flex',
              gap: 6,
              overflowX: 'auto',
              paddingBottom: 4,
              WebkitOverflowScrolling: 'touch',
              scrollbarWidth: 'none',
            }}
          >
            {PRESETS.map((p) => {
              const isSelected = currentTimeStr === p.val;
              return (
                <button
                  key={p.val}
                  type="button"
                  onClick={() => handleSelectPreset(p.val)}
                  style={{
                    flexShrink: 0,
                    padding: '5px 10px',
                    fontSize: 12,
                    fontWeight: isSelected ? 700 : 500,
                    borderRadius: 999,
                    border: isSelected ? '1px solid #7282ff' : '1px solid var(--border-color)',
                    background: isSelected ? 'rgba(66, 85, 255, 0.2)' : 'var(--bg-secondary)',
                    color: isSelected ? '#a5afff' : 'var(--text-primary)',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dual Column Picker */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 12,
            padding: '0 20px 16px',
          }}
        >
          {/* Cột GIỜ */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 4 }}>
              GIỜ (00–23)
            </div>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={() => handleHourStep(-1)}
              style={{ width: '100%', height: 28, padding: 0 }}
              aria-label="Giảm 1 giờ"
            >
              <ChevronUp size={16} />
            </button>
            <div
              ref={hourListRef}
              style={{
                width: '100%',
                height: `${LIST_HEIGHT}px`,
                overflowY: 'auto',
                borderRadius: '12px',
                background: 'var(--bg-secondary, rgba(0,0,0,0.2))',
                border: '1px solid var(--border-color)',
                padding: '4px',
                scrollSnapType: 'y proximity',
                WebkitOverflowScrolling: 'touch',
              }}
            >
              {Array.from({ length: 24 }, (_, i) => {
                const isSelected = hour === i;
                return (
                  <button
                    key={i}
                    data-hour={i}
                    type="button"
                    onClick={() => {
                      setHour(i);
                      scrollToHour(i, true);
                    }}
                    style={{
                      width: '100%',
                      height: `${ITEM_HEIGHT}px`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 15,
                      fontWeight: isSelected ? 800 : 500,
                      color: isSelected ? '#ffffff' : 'var(--text-secondary)',
                      background: isSelected ? 'var(--accent-blue, #4255ff)' : 'transparent',
                      borderRadius: '8px',
                      border: 'none',
                      cursor: 'pointer',
                      scrollSnapAlign: 'center',
                      transition: 'background 0.1s ease',
                    }}
                  >
                    {pad(i)} giờ
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={() => handleHourStep(1)}
              style={{ width: '100%', height: 28, padding: 0 }}
              aria-label="Tăng 1 giờ"
            >
              <ChevronDown size={16} />
            </button>
          </div>

          {/* Cột PHÚT */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 4 }}>
              PHÚT (00–59)
            </div>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={() => handleMinStep(-1)}
              style={{ width: '100%', height: 28, padding: 0 }}
              aria-label="Giảm 1 phút"
            >
              <ChevronUp size={16} />
            </button>
            <div
              ref={minListRef}
              style={{
                width: '100%',
                height: `${LIST_HEIGHT}px`,
                overflowY: 'auto',
                borderRadius: '12px',
                background: 'var(--bg-secondary, rgba(0,0,0,0.2))',
                border: '1px solid var(--border-color)',
                padding: '4px',
                scrollSnapType: 'y proximity',
                WebkitOverflowScrolling: 'touch',
              }}
            >
              {Array.from({ length: 60 }, (_, i) => {
                const isSelected = minute === i;
                return (
                  <button
                    key={i}
                    data-min={i}
                    type="button"
                    onClick={() => {
                      setMinute(i);
                      scrollToMin(i, true);
                    }}
                    style={{
                      width: '100%',
                      height: `${ITEM_HEIGHT}px`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 15,
                      fontWeight: isSelected ? 800 : 500,
                      color: isSelected ? '#ffffff' : 'var(--text-secondary)',
                      background: isSelected ? 'var(--accent-blue, #4255ff)' : 'transparent',
                      borderRadius: '8px',
                      border: 'none',
                      cursor: 'pointer',
                      scrollSnapAlign: 'center',
                      transition: 'background 0.1s ease',
                    }}
                  >
                    {pad(i)} phút
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={() => handleMinStep(1)}
              style={{ width: '100%', height: 28, padding: 0 }}
              aria-label="Tăng 1 phút"
            >
              <ChevronDown size={16} />
            </button>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: '12px 20px 16px',
            borderTop: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
            display: 'flex',
            gap: 10,
          }}
        >
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            style={{ flex: 1, padding: '11px', fontSize: 14, fontWeight: 600 }}
          >
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSave}
            disabled={Boolean(isFixed || isDuplicate)}
            style={{
              flex: 2,
              padding: '11px',
              fontSize: 14,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              opacity: isFixed || isDuplicate ? 0.5 : 1,
            }}
          >
            <Check size={16} />
            <span>Lưu giờ {currentTimeStr}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
