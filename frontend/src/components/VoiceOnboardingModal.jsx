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
        background: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        style={{
          background: 'var(--bg-card, #1a1b26)',
          border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.1))',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '480px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.5)',
          overflow: 'hidden',
          color: 'var(--text-main, #ffffff)',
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
              width: '44px',
              height: '44px',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, rgba(66, 153, 225, 0.2), rgba(159, 122, 234, 0.2))',
              color: '#63b3ed',
              marginBottom: '12px',
            }}
          >
            <Sparkles size={24} />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: '700', margin: '0 0 6px' }}>
            Chọn Giọng Đọc Đồng Hành
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted, #a0aec0)', margin: 0, lineHeight: 1.4 }}>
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
                  borderRadius: '10px',
                  background: isSelected
                    ? 'rgba(66, 153, 225, 0.15)'
                    : 'rgba(255, 255, 255, 0.03)',
                  border: isSelected
                    ? '1.5px solid #4299e1'
                    : '1px solid var(--border-subtle, rgba(255, 255, 255, 0.08))',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '50%',
                      border: isSelected ? '5px solid #4299e1' : '2px solid #718096',
                      background: isSelected ? '#ffffff' : 'transparent',
                      boxSizing: 'border-box',
                    }}
                  />
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: '600' }}>
                      {v.label}
                    </div>
                    {v.id === DEFAULT_KOKORO_VOICE && (
                      <span
                        style={{
                          fontSize: '11px',
                          color: '#48bb78',
                          fontWeight: '600',
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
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
                    padding: '6px 12px',
                    borderRadius: '8px',
                    background: isPlaying ? '#4299e1' : 'rgba(255, 255, 255, 0.08)',
                    color: '#ffffff',
                    border: 'none',
                    fontSize: '12px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    transition: 'background 0.15s ease',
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
            borderTop: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.08))',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={handleConfirm}
            style={{
              width: '100%',
              padding: '12px 20px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #3182ce, #63b3ed)',
              color: '#ffffff',
              border: 'none',
              fontSize: '15px',
              fontWeight: '700',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              boxShadow: '0 4px 14px rgba(66, 153, 225, 0.4)',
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
