import React, { useState, useRef } from 'react';
import { Volume2, Check, Sparkles } from 'lucide-react';
import { KOKORO_VOICES, DEFAULT_KOKORO_VOICE, kokoroClient } from '../services/kokoroClient';
import { getAppSettings, saveAppSettings } from '../services/storage';
import { audioEngine } from '../services/audioEngine';
import { downloadModelParallel, isModelCached } from '../services/parallelModelDownloader';

export default function VoiceOnboardingModal({ isOpen, onClose }) {
  const [selectedVoice, setSelectedVoice] = useState(DEFAULT_KOKORO_VOICE);
  const [playingVoiceId, setPlayingVoiceId] = useState(null);
  const audioRef = useRef(null);

  if (!isOpen) return null;

  const handlePlayPreview = (voiceId, e) => {
    e.stopPropagation();

    // 1. Priming WebAudio ngay trong event handler đồng bộ (cho iOS Safari)
    try {
      if (audioEngine && typeof audioEngine.primeOnUserGesture === 'function') {
        audioEngine.primeOnUserGesture();
      }
    } catch (_) {}

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    setPlayingVoiceId(voiceId);
    const audio = new Audio(`/audio/previews/${voiceId}.wav`);
    audioRef.current = audio;

    audio.onended = () => {
      setPlayingVoiceId(null);
    };
    audio.onerror = () => {
      setPlayingVoiceId(null);
    };

    audio.play().catch(() => {
      setPlayingVoiceId(null);
    });
  };

  const handleConfirm = () => {
    // 1. Dừng audio preview nếu đang phát
    if (audioRef.current) {
      audioRef.current.pause();
    }

    // 2. Lưu trạng thái đã chọn giọng
    try {
      localStorage.setItem('quizfast_user_voice_selected', selectedVoice);
      const currentSettings = getAppSettings();
      saveAppSettings({
        ...currentSettings,
        kokoroVoice: selectedVoice,
        useLocalKokoroTTS: true,
      });
    } catch (_) {}

    // 3. Kích hoạt Worker nạp model ngầm từ cache (hoặc tải nếu chưa có)
    isModelCached().then((cached) => {
      if (!cached) {
        downloadModelParallel().catch(() => {});
      }
      kokoroClient.loadModel().catch(() => {});
    }).catch(() => {});

    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        style={{
          background: 'var(--bg-card, #ffffff)',
          border: '1px solid var(--border-color, #e2e8f0)',
          borderRadius: '20px',
          width: '100%',
          maxWidth: '460px',
          boxShadow: '0 25px 60px -15px rgba(15, 23, 42, 0.2), 0 10px 20px -5px rgba(15, 23, 42, 0.08)',
          overflow: 'hidden',
          color: 'var(--text-primary, #0f172a)',
          animation: 'fadeIn 0.25s ease-out',
        }}
      >
        {/* Header */}
        <div style={{ padding: '24px 24px 16px', textAlign: 'center' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '48px',
              height: '48px',
              borderRadius: '50%',
              background: 'rgba(66, 85, 255, 0.1)',
              color: '#4255ff',
              marginBottom: '12px',
            }}
          >
            <Sparkles size={24} />
          </div>
          <h2 style={{ fontSize: '19px', fontWeight: '800', margin: '0 0 6px', color: 'var(--text-primary, #0f172a)' }}>
            Chọn Giọng Đọc Đồng Hành
          </h2>
          <p style={{ fontSize: '13.5px', color: 'var(--text-secondary, #64748b)', margin: 0, lineHeight: 1.5 }}>
            Bấm <strong>Nghe thử</strong> để chọn giọng phát âm bạn yêu thích nhất (có thể đổi lại bất cứ lúc nào trong Cài đặt).
          </p>
        </div>

        {/* Voice List */}
        <div style={{ padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {KOKORO_VOICES.map((v) => {
            const isSelected = selectedVoice === v.id;
            const isPlaying = playingVoiceId === v.id;

            return (
              <div
                key={v.id}
                onClick={() => setSelectedVoice(v.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: '12px',
                  background: isSelected
                    ? 'rgba(66, 85, 255, 0.06)'
                    : 'var(--bg-card, #ffffff)',
                  border: isSelected
                    ? '2px solid #4255ff'
                    : '1px solid var(--border-color, #e2e8f0)',
                  boxShadow: isSelected
                    ? '0 2px 8px rgba(66, 85, 255, 0.12)'
                    : '0 1px 3px rgba(0, 0, 0, 0.03)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '50%',
                      border: isSelected ? '6px solid #4255ff' : '2px solid var(--border-color, #cbd5e1)',
                      background: '#ffffff',
                      boxSizing: 'border-box',
                      flexShrink: 0,
                    }}
                  />
                  <div>
                    <div style={{ fontSize: '14.5px', fontWeight: '700', color: 'var(--text-primary, #0f172a)' }}>
                      {v.label}
                    </div>
                    {v.id === DEFAULT_KOKORO_VOICE && (
                      <span
                        style={{
                          fontSize: '11px',
                          color: '#16a34a',
                          background: '#f0fdf4',
                          border: '1px solid #bbf7d0',
                          fontWeight: '700',
                          textTransform: 'uppercase',
                          letterSpacing: '0.4px',
                          padding: '2px 7px',
                          borderRadius: '6px',
                          display: 'inline-block',
                          marginTop: '3px',
                        }}
                      >
                        ★ Đề xuất cho bạn
                      </span>
                    )}
                  </div>
                </div>

                {/* Preview Button */}
                <button
                  type="button"
                  onClick={(e) => handlePlayPreview(v.id, e)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '7px 13px',
                    borderRadius: '8px',
                    background: isPlaying ? '#4255ff' : 'rgba(66, 85, 255, 0.08)',
                    color: isPlaying ? '#ffffff' : '#4255ff',
                    border: isPlaying ? 'none' : '1px solid rgba(66, 85, 255, 0.22)',
                    fontSize: '12.5px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    flexShrink: 0,
                  }}
                >
                  <Volume2 size={15} style={{ animation: isPlaying ? 'pulse 1s infinite' : 'none' }} />
                  {isPlaying ? 'Đang phát' : 'Nghe thử'}
                </button>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 20px 20px',
            borderTop: '1px solid var(--border-color, #e2e8f0)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={handleConfirm}
            style={{
              width: '100%',
              padding: '13px 20px',
              borderRadius: '12px',
              background: 'linear-gradient(135deg, #4255ff 0%, #3142e6 100%)',
              color: '#ffffff',
              border: 'none',
              fontSize: '15px',
              fontWeight: '700',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              boxShadow: '0 4px 14px rgba(66, 85, 255, 0.35)',
              transition: 'all 0.15s ease',
            }}
          >
            <Check size={18} />
            Bắt đầu học ngay
          </button>
        </div>
      </div>
    </div>
  );
}
