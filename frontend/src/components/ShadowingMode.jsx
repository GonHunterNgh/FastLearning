import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Sparkles,
  Trophy,
  Info,
  Play,
  Square,
} from 'lucide-react';
import { playAudio, stopAudio } from '../services/api';
import { cleanTextForTTS } from '../services/termParser';
import { audioPrefetchManager } from '../services/audioPrefetchManager';
import { getWeakCards } from '../services/srsEngine';
import { recordStudyActivity } from '../services/streakService';
import { recordDailyActivity } from '../services/analyticsEngine';
import {
  getSpeechRecognitionCtor,
  isSpeechRecognitionSupported,
  evaluateShadowing,
  getShadowingPrompt,
  normalizeAccentCode,
} from '../services/shadowingEngine';
import {
  createAudioRecorderVad,
  isAudioRecorderSupported,
  revokeRecordingUrl,
} from '../services/audioRecorderVad';
import { assessPronunciation } from '../services/visemeEngine';
import { toast } from '../services/toast';
import LobbyDeckSelector from './LobbyDeckSelector';
import VisemeMouthCard from './VisemeMouthCard';

export default function ShadowingMode({
  cards = [],
  activeSetTitle = '',
  onExit,
  allSets = [],
  recentCards = [],
  // Optional StudyModeStage compatibility aliases
  set = null,
  sets = [],
  recentLearnedCards = [],
  onSelectSet,
  onBackToLearn,
}) {
  const handleExit = onExit || onBackToLearn;
  const resolvedSets = allSets.length > 0 ? allSets : sets;
  const resolvedRecent = recentCards.length > 0 ? recentCards : recentLearnedCards;

  const baseSet = useMemo(() => {
    if (Array.isArray(cards) && cards.length > 0) {
      return {
        id: set?.id || 'current',
        title: activeSetTitle || set?.title || 'Bộ từ hiện tại',
        cards,
      };
    }
    if (set && Array.isArray(set.cards)) {
      return {
        ...set,
        title: activeSetTitle || set.title || 'Bộ từ hiện tại',
      };
    }
    return {
      id: 'current',
      title: activeSetTitle || 'Bộ từ hiện tại',
      cards: [],
    };
  }, [cards, activeSetTitle, set]);

  const weakDeckCards = useMemo(() => {
    const sourceSets = resolvedSets.length > 0 ? resolvedSets : (baseSet.cards.length > 0 ? [baseSet] : []);
    return getWeakCards(sourceSets);
  }, [resolvedSets, baseSet]);

  const [selectedDeckSource, setSelectedDeckSource] = useState('current');
  const [practiceScope, setPracticeScope] = useState('word'); // 'word' | 'sentence'
  const [speechLang, setSpeechLang] = useState('en-US'); // 'en-US' | 'en-GB'
  const [showMeaning, setShowMeaning] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [evaluation, setEvaluation] = useState(null);
  const [micError, setMicError] = useState('');
  const [useSelfCheck, setUseSelfCheck] = useState(false);
  const [sessionScores, setSessionScores] = useState([]);
  const [isFinished, setIsFinished] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [isVadActive, setIsVadActive] = useState(false);
  const [vadSpeechDetected, setVadSpeechDetected] = useState(false);
  const [userRecording, setUserRecording] = useState(null);
  const [isPlayingUserVoice, setIsPlayingUserVoice] = useState(false);
  const [assessment, setAssessment] = useState(null);
  const [isAssessing, setIsAssessing] = useState(false);
  const [selectedWordIdx, setSelectedWordIdx] = useState(null);

  const recognitionRef = useRef(null);
  const vadRecorderRef = useRef(null);
  const userAudioRef = useRef(null);
  const userRecordingUrlRef = useRef('');
  const assessAbortRef = useRef(null);
  const finalizedRecordingRef = useRef(null);
  const attemptIdRef = useRef(0);
  const recordedCardIdsRef = useRef(new Set());
  const speechSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const recorderSupported = useMemo(() => isAudioRecorderSupported(), []);

  const effectiveDeck = useMemo(() => {
    if (selectedDeckSource === 'weak' && weakDeckCards.length >= 1) {
      return { id: 'weak', title: 'Từ hay quên', cards: weakDeckCards };
    }
    if (selectedDeckSource === 'recent' && resolvedRecent.length >= 1) {
      return { id: 'recent', title: 'Các từ vừa học gần nhất', cards: resolvedRecent };
    }
    if (selectedDeckSource !== 'current' && selectedDeckSource !== 'recent' && selectedDeckSource !== 'weak') {
      const target = resolvedSets.find((s) => s.id === selectedDeckSource);
      if (target && Array.isArray(target.cards)) {
        return target;
      }
    }
    return baseSet;
  }, [selectedDeckSource, weakDeckCards, resolvedRecent, resolvedSets, baseSet]);

  const effectiveCards = effectiveDeck?.cards || [];
  const deckSignature = `${effectiveDeck?.id || 'none'}:${effectiveCards.length}:${selectedDeckSource}`;
  const prevDeckSigRef = useRef(deckSignature);

  const stopUserPlayback = useCallback(() => {
    if (userAudioRef.current) {
      try {
        userAudioRef.current.pause();
        userAudioRef.current.currentTime = 0;
      } catch {}
      userAudioRef.current = null;
    }
    setIsPlayingUserVoice(false);
  }, []);

  const clearUserRecording = useCallback(() => {
    stopUserPlayback();
    if (userRecordingUrlRef.current) {
      revokeRecordingUrl(userRecordingUrlRef.current);
      userRecordingUrlRef.current = '';
    }
    finalizedRecordingRef.current = null;
    setUserRecording(null);
  }, [stopUserPlayback]);

  const cancelAssessment = useCallback(() => {
    if (assessAbortRef.current) {
      try {
        assessAbortRef.current.abort();
      } catch {}
      assessAbortRef.current = null;
    }
    setIsAssessing(false);
  }, []);

  const stopVadRecorder = useCallback((cancelOnly = false) => {
    let stopResult = null;
    if (vadRecorderRef.current) {
      try {
        if (cancelOnly) {
          vadRecorderRef.current.cancel();
        } else {
          stopResult = vadRecorderRef.current.stop();
        }
      } catch {}
    }
    setMicLevel(0);
    setIsVadActive(false);
    setVadSpeechDetected(false);
    return stopResult;
  }, []);

  const stopRecognition = useCallback((options = {}) => {
    const cancelVad = Boolean(options?.cancelVad);
    const preserveVadStopping = Boolean(options?.preserveVadStopping);
    if (cancelVad) {
      attemptIdRef.current += 1;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort?.();
        recognitionRef.current.stop?.();
      } catch {}
      recognitionRef.current = null;
    }
    const vadState = vadRecorderRef.current?.getState?.();
    if (preserveVadStopping && (vadState === 'stopping' || vadState === 'stopped')) {
      setMicLevel(0);
      setIsVadActive(false);
      setVadSpeechDetected(false);
    } else {
      stopVadRecorder(cancelVad);
    }
    setIsListening(false);
  }, [stopVadRecorder]);

  // Reset session when deck changes
  useEffect(() => {
    if (prevDeckSigRef.current === deckSignature) return;
    prevDeckSigRef.current = deckSignature;
    stopRecognition({ cancelVad: true });
    stopAudio();
    cancelAssessment();
    clearUserRecording();
    setCurrentIndex(0);
    setLiveTranscript('');
    setEvaluation(null);
    setAssessment(null);
    setSelectedWordIdx(null);
    setMicError('');
    setSessionScores([]);
    setIsFinished(false);
    recordedCardIdsRef.current = new Set();
  }, [deckSignature, stopRecognition, cancelAssessment, clearUserRecording]);

  // Cleanup recognition, VAD recorder, user recording URL, assessment, and audio on unmount
  useEffect(() => {
    return () => {
      stopRecognition({ cancelVad: true });
      cancelAssessment();
      stopUserPlayback();
      if (vadRecorderRef.current) {
        try {
          vadRecorderRef.current.dispose();
        } catch {}
        vadRecorderRef.current = null;
      }
      if (userRecordingUrlRef.current) {
        revokeRecordingUrl(userRecordingUrlRef.current);
        userRecordingUrlRef.current = '';
      }
      stopAudio();
    };
  }, [stopRecognition, cancelAssessment, stopUserPlayback]);

  const currentCard = effectiveCards[currentIndex] || null;
  const prompt = useMemo(
    () => getShadowingPrompt(currentCard, practiceScope),
    [currentCard, practiceScope]
  );

  // Prefetch current and next cards using Studio TTS / tiered cache
  useEffect(() => {
    if (!currentCard || isFinished) return;
    const nextCard = effectiveCards[currentIndex + 1];
    audioPrefetchManager.prefetchCardsNow([currentCard, nextCard].filter(Boolean), undefined, {
      headwordsOnly: practiceScope === 'word',
    });
  }, [currentCard, effectiveCards, currentIndex, practiceScope, isFinished]);

  const handlePlayModel = useCallback(async (textOverride = null) => {
    const rawText = textOverride || prompt.targetText;
    const clean = cleanTextForTTS(rawText);
    if (!clean) return;
    stopUserPlayback();
    const vadState = vadRecorderRef.current?.getState?.();
    if (vadState === 'stopping' || vadState === 'stopped') {
      // Preserve in-flight onstop flush so replay Blob is not discarded
      stopRecognition({ cancelVad: false, preserveVadStopping: true });
    } else {
      stopRecognition({ cancelVad: true });
    }
    setIsPlayingAudio(true);
    try {
      await playAudio(clean);
    } catch (err) {
      const msg = (typeof navigator !== 'undefined' && !navigator.onLine)
        ? 'Mất kết nối mạng. Vui lòng kiểm tra lại.'
        : (err?.message || 'Chưa thể phát âm mẫu lúc này.');
      toast(msg, { type: 'error', key: 'tts' });
    } finally {
      setIsPlayingAudio(false);
    }
  }, [prompt.targetText, stopRecognition, stopUserPlayback]);

  const handlePlayUserVoice = useCallback(() => {
    const url = userRecording?.url;
    if (!url) return;
    if (isPlayingUserVoice) {
      stopUserPlayback();
      return;
    }
    stopAudio();
    stopRecognition({ cancelVad: true });
    stopUserPlayback();

    try {
      const audio = new Audio(url);
      userAudioRef.current = audio;
      setIsPlayingUserVoice(true);
      audio.onended = () => {
        if (userAudioRef.current !== audio) return;
        userAudioRef.current = null;
        setIsPlayingUserVoice(false);
      };
      audio.onerror = () => {
        if (userAudioRef.current !== audio) return;
        userAudioRef.current = null;
        setIsPlayingUserVoice(false);
        toast('Không thể phát lại bản ghi âm vừa rồi.', { type: 'error', key: 'vad-play' });
      };
      const maybePromise = audio.play();
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          if (userAudioRef.current !== audio) return;
          userAudioRef.current = null;
          setIsPlayingUserVoice(false);
        });
      }
    } catch {
      setIsPlayingUserVoice(false);
    }
  }, [userRecording?.url, isPlayingUserVoice, stopRecognition, stopUserPlayback]);

  const runPhonemeAssessment = useCallback(async (expectedText, spokenTranscript, options = {}) => {
    if (!expectedText || !spokenTranscript || !String(spokenTranscript).trim()) return;
    const rawDuration = options && typeof options === 'object' ? options.durationMs : options;
    const audioBlob = options && typeof options === 'object' ? (options.audioBlob || null) : null;
    const durationMs = rawDuration != null && Number.isFinite(Number(rawDuration)) && Number(rawDuration) > 0
      ? Number(rawDuration)
      : null;

    cancelAssessment();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    assessAbortRef.current = controller;
    setIsAssessing(true);

    try {
      const res = await assessPronunciation({
        expectedText,
        spokenTranscript,
        accent: normalizeAccentCode(speechLang),
        durationMs,
        audioBlob,
        signal: controller?.signal || null,
      });
      if (controller?.signal?.aborted) return;
      setAssessment(res);
      if (Array.isArray(res?.words) && res.words.length > 0) {
        const flaggedIdx = res.words.findIndex((w) => w.status !== 'ok');
        setSelectedWordIdx(flaggedIdx >= 0 ? flaggedIdx : 0);
      } else {
        setSelectedWordIdx(null);
      }
    } catch {
      // Ignore abort errors when user cancels or restarts an attempt
    } finally {
      if (assessAbortRef.current === controller) {
        assessAbortRef.current = null;
        setIsAssessing(false);
      }
    }
  }, [cancelAssessment, speechLang]);

  const finalizeVadAndAssess = useCallback(async (expectedText, spokenTranscript, attemptId) => {
    let finalized = finalizedRecordingRef.current;
    const vad = vadRecorderRef.current;
    if (vad) {
      const vadState = vad.getState?.();
      if (vadState === 'starting' || vadState === 'recording' || vadState === 'stopping') {
        const stopPromise = stopVadRecorder(false);
        if (stopPromise && typeof stopPromise.then === 'function') {
          let timeoutId = null;
          try {
            const settled = await Promise.race([
              stopPromise,
              new Promise((resolve) => {
                timeoutId = setTimeout(() => resolve(undefined), 600);
              }),
            ]);
            if (settled !== undefined) {
              finalized = settled;
            } else if (attemptIdRef.current === attemptId) {
              finalized = finalizedRecordingRef.current;
            }
          } catch {
            finalized = finalizedRecordingRef.current;
          } finally {
            if (timeoutId !== null) clearTimeout(timeoutId);
          }
        }
      } else {
        setMicLevel(0);
        setIsVadActive(false);
        setVadSpeechDetected(false);
      }
    }

    if (attemptIdRef.current !== attemptId) return;
    const durationMs = finalized?.durationMs > 0 ? finalized.durationMs : null;
    const audioBlob = finalized?.blob || null;
    await runPhonemeAssessment(expectedText, spokenTranscript, { durationMs, audioBlob });
  }, [stopVadRecorder, runPhonemeAssessment]);

  const recordCardProgress = useCallback((card, accuracy, passed) => {
    if (!card) return;
    const cardKey = `${card.originSetId || ''}:${card.id || prompt.word}`;
    if (!recordedCardIdsRef.current.has(cardKey)) {
      recordedCardIdsRef.current.add(cardKey);
      try {
        recordStudyActivity(1);
        recordDailyActivity(1, { correct: passed, incorrect: !passed });
      } catch {}
    }
    setSessionScores((prev) => {
      const filtered = prev.filter((item) => item.index !== currentIndex);
      return [...filtered, { index: currentIndex, word: prompt.word, accuracy, passed }];
    });
  }, [currentIndex, prompt.word]);

  const handleStartListening = useCallback(() => {
    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      setUseSelfCheck(true);
      return;
    }

    stopAudio();
    stopUserPlayback();
    cancelAssessment();
    clearUserRecording();
    stopRecognition({ cancelVad: true });
    setMicError('');
    setLiveTranscript('');
    setEvaluation(null);
    setAssessment(null);
    setSelectedWordIdx(null);

    try {
      const currentAttemptId = attemptIdRef.current + 1;
      attemptIdRef.current = currentAttemptId;
      finalizedRecordingRef.current = null;
      const isSafariLike = typeof navigator !== 'undefined'
        && /Safari/i.test(navigator.userAgent || '')
        && !/Chrome|Chromium|Edg|CriOS/i.test(navigator.userAgent || '');

      const startRecognitionSession = ({ enableVad = true, isRetry = false } = {}) => {
        const recognition = new SpeechCtor();
        recognition.lang = speechLang;
        recognition.interimResults = true;
        recognition.continuous = true;
        recognition.maxAlternatives = 5;
        recognitionRef.current = recognition;

        let latestTranscript = '';
        let assessedFinal = false;
        let startedAt = 0;
        let hadFatalError = false;
        let vadDelayTimer = null;
        let postSpeechTimer = null;

        const clearTimers = () => {
          if (vadDelayTimer) { clearTimeout(vadDelayTimer); vadDelayTimer = null; }
          if (postSpeechTimer) { clearTimeout(postSpeechTimer); postSpeechTimer = null; }
        };

        const pickBestTranscript = (resultList) => {
          let bestFinal = '';
          let bestInterim = '';
          for (let i = 0; i < resultList.length; i++) {
            const res = resultList[i];
            if (!res || !res.length) continue;
            let bestAlt = res[0]?.transcript || '';
            if (res.length > 1) {
              let bestScore = evaluateShadowing(prompt.targetText, bestAlt).accuracy;
              for (let a = 1; a < res.length; a++) {
                const altText = res[a]?.transcript || '';
                if (!altText) continue;
                const sc = evaluateShadowing(prompt.targetText, altText).accuracy;
                if (sc > bestScore) {
                  bestScore = sc;
                  bestAlt = altText;
                }
              }
            }
            if (res.isFinal) {
              bestFinal += ` ${bestAlt}`;
            } else {
              bestInterim += ` ${bestAlt}`;
            }
          }
          return { finalText: bestFinal.trim(), interimText: bestInterim.trim() };
        };

        recognition.onstart = () => {
          if (attemptIdRef.current !== currentAttemptId) return;
          startedAt = Date.now();
          setIsListening(true);
          // Chỉ khởi động VAD MediaRecorder SAU khi SpeechRecognition đã mở mic ổn định
          // (và bỏ qua trên Safari vì getUserMedia song song sẽ cướp mic khiến SpeechRecognition tắt ngay)
          if (enableVad && recorderSupported && !isSafariLike) {
            vadDelayTimer = setTimeout(() => {
              if (attemptIdRef.current !== currentAttemptId || recognitionRef.current !== recognition) return;
              if (vadRecorderRef.current) {
                try { vadRecorderRef.current.dispose(); } catch {}
                vadRecorderRef.current = null;
              }
              const vad = createAudioRecorderVad({
                silenceMs: 2200,
                maxDurationMs: 20000,
                speechThreshold: 14,
                onStart: () => {
                  if (attemptIdRef.current !== currentAttemptId) return;
                  setIsVadActive(true);
                },
                onLevel: (lvl) => {
                  if (attemptIdRef.current !== currentAttemptId) return;
                  setMicLevel(lvl);
                },
                onSpeechStart: () => {
                  if (attemptIdRef.current !== currentAttemptId) return;
                  setVadSpeechDetected(true);
                },
                onSilenceStop: () => {
                  if (attemptIdRef.current !== currentAttemptId) return;
                  // Chỉ dừng khi user đã thực sự nói ra lời (tránh tắt mic ngay lúc mới bấm)
                  if (!latestTranscript.trim()) return;
                  try { recognitionRef.current?.stop?.(); } catch {}
                },
                onComplete: (recording) => {
                  if (attemptIdRef.current !== currentAttemptId) {
                    if (recording?.url) revokeRecordingUrl(recording.url);
                    return;
                  }
                  if (userRecordingUrlRef.current && userRecordingUrlRef.current !== recording.url) {
                    revokeRecordingUrl(userRecordingUrlRef.current);
                  }
                  userRecordingUrlRef.current = recording.url;
                  finalizedRecordingRef.current = recording;
                  setUserRecording(recording);
                  setMicLevel(0);
                  setIsVadActive(false);
                  setVadSpeechDetected(false);
                },
                onError: () => {
                  if (attemptIdRef.current !== currentAttemptId) return;
                  setMicLevel(0);
                  setIsVadActive(false);
                  setVadSpeechDetected(false);
                },
              });
              vadRecorderRef.current = vad;
              vad.start();
            }, 350);
          }
        };

        recognition.onresult = (event) => {
          if (attemptIdRef.current !== currentAttemptId) return;
          const { finalText, interimText } = pickBestTranscript(event.results);
          const combined = (finalText || interimText).trim();
          if (combined) {
            latestTranscript = combined;
            setLiveTranscript(combined);
          }

          if (postSpeechTimer) clearTimeout(postSpeechTimer);
          if (finalText) {
            // Đợi ngắn 1.1s sau đoạn final để user nói nốt nếu đang đọc câu dài, rồi tự chốt điểm
            postSpeechTimer = setTimeout(() => {
              if (attemptIdRef.current !== currentAttemptId || assessedFinal) return;
              assessedFinal = true;
              const result = evaluateShadowing(prompt.targetText, latestTranscript.trim());
              setEvaluation(result);
              recordCardProgress(currentCard, result.accuracy, result.passed);
              finalizeVadAndAssess(prompt.targetText, latestTranscript.trim(), currentAttemptId);
              try { recognition.stop(); } catch {}
            }, 1100);
          }
        };

        recognition.onerror = (event) => {
          clearTimers();
          const errCode = event?.error || '';
          if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
            hadFatalError = true;
            setMicError('Trình duyệt chưa được cấp quyền Micro. Bạn có thể cấp quyền hoặc dùng chế độ tự kiểm tra bên dưới.');
            setUseSelfCheck(true);
          } else if (errCode === 'audio-capture') {
            hadFatalError = true;
            setMicError('Không tìm thấy thiết bị Micro. Hãy dùng chế độ tự nhại theo bên dưới.');
            setUseSelfCheck(true);
          } else if (errCode === 'no-speech') {
            // Không báo lỗi sớm nếu sẽ auto-retry ở onend
            if (isRetry || (startedAt && Date.now() - startedAt > 1500)) {
              setMicError('Chưa nghe thấy giọng nói. Hãy bấm Micro và đọc rõ gần thiết bị hơn nhé.');
            }
          } else if (errCode && errCode !== 'aborted') {
            setMicError('Nhận diện giọng nói tạm thời gián đoạn. Thử lại hoặc tự kiểm tra nhé.');
          }
          stopVadRecorder(errCode === 'not-allowed' || errCode === 'audio-capture');
          setIsListening(false);
        };

        recognition.onend = () => {
          clearTimers();
          const elapsed = startedAt ? Date.now() - startedAt : 0;
          recognitionRef.current = null;

          // Nếu trình duyệt tự ngắt mic quá sớm (< 700ms) khi chưa nghe được gì thì tự retry 1 lần không bật VAD
          if (
            !isRetry &&
            !hadFatalError &&
            !latestTranscript.trim() &&
            attemptIdRef.current === currentAttemptId &&
            elapsed < 700
          ) {
            stopVadRecorder(true);
            startRecognitionSession({ enableVad: false, isRetry: true });
            return;
          }

          setIsListening(false);
          if (latestTranscript.trim()) {
            setEvaluation((prev) => {
              if (prev) return prev;
              const result = evaluateShadowing(prompt.targetText, latestTranscript.trim());
              recordCardProgress(currentCard, result.accuracy, result.passed);
              return result;
            });
            if (!assessedFinal) {
              assessedFinal = true;
              finalizeVadAndAssess(prompt.targetText, latestTranscript.trim(), currentAttemptId);
            } else {
              stopVadRecorder(false);
            }
          } else {
            stopVadRecorder(false);
          }
        };

        recognition.start();
      };

      startRecognitionSession({ enableVad: true, isRetry: false });
    } catch {
      stopVadRecorder(true);
      setMicError('Không thể khởi động Micro trên trình duyệt này. Hãy dùng chế độ tự kiểm tra bên dưới.');
      setUseSelfCheck(true);
      setIsListening(false);
    }
  }, [
    speechLang,
    prompt.targetText,
    currentCard,
    recorderSupported,
    stopAudio,
    stopUserPlayback,
    cancelAssessment,
    clearUserRecording,
    stopRecognition,
    stopVadRecorder,
    recordCardProgress,
    finalizeVadAndAssess,
  ]);

  const handleToggleMic = useCallback(() => {
    if (isListening) {
      stopRecognition();
    } else {
      handleStartListening();
    }
  }, [isListening, stopRecognition, handleStartListening]);

  const handleSelfCheck = useCallback((passed) => {
    const score = passed ? 100 : 50;
    const simulated = evaluateShadowing(prompt.targetText, passed ? prompt.targetText : '');
    setEvaluation({
      ...simulated,
      accuracy: score,
      passed,
      grade: passed ? 'excellent' : 'retry',
      isSelfCheck: true,
    });
    recordCardProgress(currentCard, score, passed);
  }, [prompt.targetText, currentCard, recordCardProgress]);

  const handleGoToCard = useCallback((nextIdx) => {
    stopRecognition({ cancelVad: true });
    stopAudio();
    cancelAssessment();
    clearUserRecording();
    setLiveTranscript('');
    setEvaluation(null);
    setAssessment(null);
    setSelectedWordIdx(null);
    setMicError('');

    if (nextIdx >= effectiveCards.length) {
      setIsFinished(true);
      import('canvas-confetti')
        .then(({ default: confetti }) => {
          confetti({
            particleCount: 80,
            spread: 80,
            ticks: 60,
            origin: { y: 0.55 },
          });
        })
        .catch(() => {});
      return;
    }

    setCurrentIndex(Math.max(0, nextIdx));
  }, [effectiveCards.length, stopRecognition, cancelAssessment, clearUserRecording]);

  const handleRetryCard = useCallback(() => {
    stopRecognition({ cancelVad: true });
    cancelAssessment();
    clearUserRecording();
    setLiveTranscript('');
    setEvaluation(null);
    setAssessment(null);
    setSelectedWordIdx(null);
    setMicError('');
  }, [stopRecognition, cancelAssessment, clearUserRecording]);

  const handleRestartSession = useCallback(() => {
    stopRecognition({ cancelVad: true });
    stopAudio();
    cancelAssessment();
    clearUserRecording();
    setCurrentIndex(0);
    setLiveTranscript('');
    setEvaluation(null);
    setAssessment(null);
    setSelectedWordIdx(null);
    setMicError('');
    setSessionScores([]);
    setIsFinished(false);
    recordedCardIdsRef.current = new Set();
  }, [stopRecognition, cancelAssessment, clearUserRecording]);

  const showDeckSelector =
    resolvedSets.length > 0 || resolvedRecent.length > 0 || weakDeckCards.length > 0;

  // Empty state
  if (!effectiveCards || effectiveCards.length === 0) {
    return (
      <div className="study-mode-container">
        <div
          className="srs-complete-card"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: 18,
            padding: '32px 20px',
            textAlign: 'center',
          }}
        >
          <AlertCircle size={44} color="#f59e0b" style={{ margin: '0 auto 14px' }} />
          <h2 className="resume-title" style={{ color: 'var(--text-primary)' }}>
            Chưa có từ vựng để luyện nói
          </h2>
          <p className="resume-desc" style={{ color: 'var(--text-secondary)' }}>
            Hãy chọn một học phần có từ vựng hoặc quay lại thẻ ghi nhớ.
          </p>
          {showDeckSelector && (
            <div style={{ maxWidth: 420, margin: '16px auto', textAlign: 'left' }}>
              <LobbyDeckSelector
                id="shadowing-empty-deck-select"
                label="Chọn bộ từ luyện nói:"
                selectedDeckSource={selectedDeckSource}
                setSelectedDeckSource={setSelectedDeckSource}
                set={baseSet}
                sets={resolvedSets}
                recentLearnedCards={resolvedRecent}
                weakCards={weakDeckCards}
                minCards={1}
                onSelectSet={onSelectSet}
              />
            </div>
          )}
          {handleExit && (
            <div className="resume-actions" style={{ marginTop: 20 }}>
              <button type="button" className="btn btn-primary" onClick={handleExit}>
                <ArrowLeft size={16} />
                <span>Về Flashcard</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Finished summary screen
  if (isFinished) {
    const practicedCount = sessionScores.length || effectiveCards.length;
    const avgAccuracy =
      sessionScores.length > 0
        ? Math.round(sessionScores.reduce((sum, s) => sum + s.accuracy, 0) / sessionScores.length)
        : 100;
    const passedCount = sessionScores.filter((s) => s.passed).length;

    return (
      <div className="study-mode-container">
        <div className="spelling-finish-card" style={{ textAlign: 'center' }}>
          <div className="resume-icon-badge" style={{ background: 'rgba(35, 194, 137, 0.15)', color: '#23c289' }}>
            <Trophy size={46} />
          </div>
          <h2 className="resume-title" style={{ color: 'var(--text-primary)' }}>
            Hoàn thành phiên luyện nói!
          </h2>
          <p className="resume-desc" style={{ color: 'var(--text-secondary)' }}>
            Bạn đã luyện phát âm và nhại giọng cho bộ <strong>{effectiveDeck?.title}</strong>.
          </p>

          <div className="srs-stats-pills-row" style={{ margin: '22px 0' }}>
            <div className="srs-stat-pill">
              <span className="pill-label">Độ khớp trung bình</span>
              <span className="pill-val text-success">{avgAccuracy}%</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Đạt chuẩn (≥80%)</span>
              <span className="pill-val text-primary">{passedCount} / {practicedCount} từ</span>
            </div>
          </div>

          <div className="resume-actions" style={{ marginTop: 22, display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            {handleExit && (
              <button type="button" className="btn btn-secondary" onClick={handleExit} style={{ minHeight: 44 }}>
                <ArrowLeft size={16} />
                <span>Về Flashcard</span>
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={handleRestartSession} style={{ minHeight: 44 }}>
              <RotateCw size={17} />
              <span>Luyện nói lại</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progressPct = Math.min(100, Math.round(((currentIndex + 1) / effectiveCards.length) * 100));
  const shouldShowSelfCheck = !speechSupported || useSelfCheck;

  return (
    <div className="study-mode-container shadowing-mode-container" style={{ maxWidth: 680, margin: '0 auto', width: '100%' }}>
      {/* Top Bar: Counter + Mode Toggle + Accent */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
            Từ <strong>{currentIndex + 1}</strong> / {effectiveCards.length}
          </span>
          {prompt.hasExample && (
            <div
              role="group"
              aria-label="Phạm vi luyện nói"
              style={{
                display: 'inline-flex',
                borderRadius: 999,
                border: '1px solid var(--border-color)',
                background: 'var(--bg-secondary)',
                padding: 2,
              }}
            >
              <button
                type="button"
                className={`shadowing-scope-btn ${practiceScope === 'word' ? 'is-active' : ''}`}
                onClick={() => {
                  setPracticeScope('word');
                  handleRetryCard();
                }}
                style={{
                  minHeight: 40,
                  padding: '8px 14px',
                  borderRadius: 999,
                  border: 'none',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  whiteSpace: 'nowrap',
                  background: practiceScope === 'word' ? 'var(--accent-blue)' : 'transparent',
                  color: practiceScope === 'word' ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                Từ vựng
              </button>
              <button
                type="button"
                className={`shadowing-scope-btn ${practiceScope === 'sentence' ? 'is-active' : ''}`}
                onClick={() => {
                  setPracticeScope('sentence');
                  handleRetryCard();
                }}
                style={{
                  minHeight: 40,
                  padding: '8px 14px',
                  borderRadius: 999,
                  border: 'none',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  whiteSpace: 'nowrap',
                  background: practiceScope === 'sentence' ? 'var(--accent-blue)' : 'transparent',
                  color: practiceScope === 'sentence' ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                Câu ví dụ
              </button>
            </div>
          )}
        </div>

        {speechSupported && (
          <select
            aria-label="Giọng nhận diện"
            value={speechLang}
            onChange={(e) => setSpeechLang(e.target.value)}
            className="lobby-deck-select lobby-deck-select-compact"
          >
            <option value="en-US">Anh - Mỹ (en-US)</option>
            <option value="en-GB">Anh - Anh (en-GB)</option>
          </select>
        )}
      </div>

      {/* Optional Deck Selector */}
      {showDeckSelector && (
        <div style={{ marginBottom: 12 }}>
          <LobbyDeckSelector
            id="shadowing-deck-select"
            label="Bộ từ luyện nói:"
            selectedDeckSource={selectedDeckSource}
            setSelectedDeckSource={setSelectedDeckSource}
            set={baseSet}
            sets={resolvedSets}
            recentLearnedCards={resolvedRecent}
            weakCards={weakDeckCards}
            minCards={1}
            onSelectSet={onSelectSet}
          />
        </div>
      )}

      {/* Progress Bar */}
      <div className="test-progress-bar-container" style={{ margin: '6px 0 18px 0' }}>
        <div
          className="test-progress-fill"
          style={{
            width: `${progressPct}%`,
            background: 'var(--accent-blue)',
          }}
        />
      </div>

      {/* Main Shadowing Card */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: 18,
          padding: 'clamp(18px, 3vw, 28px)',
          boxShadow: '0 8px 28px rgba(0, 0, 0, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        {/* Target Word / Sentence Display */}
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              fontWeight: 700,
              color: 'var(--text-secondary)',
              textTransform: 'uppercase',
              letterSpacing: 0.6,
              marginBottom: 8,
            }}
          >
            <Sparkles size={13} color="var(--accent-blue)" />
            <span>{practiceScope === 'sentence' && prompt.hasExample ? 'Nghe & nhại lại câu ví dụ' : 'Nghe & đọc lại từ vựng'}</span>
          </div>

          <div
            data-testid="shadowing-target-text"
            style={{
              fontSize: practiceScope === 'sentence' && prompt.hasExample ? 'clamp(19px, 3vw, 24px)' : 'clamp(26px, 4.5vw, 34px)',
              fontWeight: 800,
              color: 'var(--text-primary)',
              lineHeight: 1.35,
              wordBreak: 'break-word',
            }}
          >
            {prompt.targetText}
          </div>

          {/* POS + IPA */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexWrap: 'wrap',
              gap: 8,
              marginTop: 8,
            }}
          >
            {prompt.posTag && (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '2px 9px',
                  borderRadius: 999,
                  background: 'var(--accent-blue-light)',
                  color: 'var(--accent-interactive-text, var(--accent-blue))',
                }}
              >
                ({prompt.posTag})
              </span>
            )}
            {prompt.ipa && (
              <span style={{ fontSize: 15, color: 'var(--text-secondary)', fontWeight: 500 }}>
                {prompt.ipa}
              </span>
            )}
          </div>

          {/* Meaning Toggle */}
          {prompt.meaning && (
            <div style={{ marginTop: 12 }}>
              {showMeaning ? (
                <div style={{ fontSize: 14.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  {prompt.meaning}
                </div>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowMeaning((v) => !v)}
                style={{
                  marginTop: 6,
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 40,
                }}
              >
                {showMeaning ? <EyeOff size={13} /> : <Eye size={13} />}
                <span>{showMeaning ? 'Ẩn nghĩa tiếng Việt' : 'Hiện nghĩa tiếng Việt'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Audio & Microphone Action Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <button
            type="button"
            className={`btn btn-secondary ${isPlayingAudio ? 'playing' : ''}`}
            onClick={() => handlePlayModel()}
            style={{
              minHeight: 48,
              padding: '10px 20px',
              borderRadius: 999,
              fontSize: 14,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              whiteSpace: 'nowrap',
            }}
          >
            <Volume2 size={19} />
            <span>{isPlayingAudio ? 'Đang phát...' : 'Nghe giọng mẫu'}</span>
          </button>

          {userRecording?.url && (
            <button
              type="button"
              className="vad-replay-btn"
              onClick={handlePlayUserVoice}
              data-testid="shadowing-replay-btn"
            >
              {isPlayingUserVoice ? <Square size={16} /> : <Play size={16} />}
              <span>{isPlayingUserVoice ? 'Dừng phát lại' : 'Nghe lại giọng mình'}</span>
            </button>
          )}

          {speechSupported && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleToggleMic}
              aria-pressed={isListening}
              data-testid="shadowing-mic-btn"
              style={{
                minHeight: 48,
                padding: '10px 24px',
                borderRadius: 999,
                fontSize: 14,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                whiteSpace: 'nowrap',
                background: isListening ? '#ef4444' : undefined,
                borderColor: isListening ? '#ef4444' : undefined,
              }}
            >
              {isListening ? <MicOff size={19} /> : <Mic size={19} />}
              <span>{isListening ? 'Đang nghe... (Chạm để dừng)' : 'Bấm nói để kiểm tra'}</span>
            </button>
          )}
        </div>

        {/* Live Transcript while listening */}
        {(isListening || liveTranscript) && (
          <div
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: 12,
              padding: '12px 14px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>
              {isListening ? '🎙️ Đang nhận diện giọng nói...' : 'Bạn vừa đọc:'}
            </div>
            <div style={{ fontSize: 15.5, fontWeight: 600, color: 'var(--text-primary)', minHeight: 22 }}>
              {liveTranscript || '...'}
            </div>
            {isListening && isVadActive && (
              <div className="vad-meter-box">
                <div className="vad-meter-track" aria-hidden="true">
                  <div
                    className={`vad-meter-fill ${vadSpeechDetected ? 'is-speaking' : ''}`}
                    style={{ width: `${Math.max(4, Math.min(100, micLevel))}%` }}
                  />
                </div>
                <span className="vad-meter-hint">
                  {vadSpeechDetected
                    ? 'Đang thu giọng • Tự dừng khi ngừng nói 1.8s'
                    : 'Bắt đầu nói • Tự dừng khi ngừng nói 1.8s'}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Mic Error */}
        {micError && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: 'var(--text-primary)',
              fontSize: 13,
            }}
          >
            <AlertCircle size={16} color="#f59e0b" style={{ flexShrink: 0 }} />
            <span>{micError}</span>
          </div>
        )}

        {/* Evaluation Result: Word-by-word green/red match diff + Accuracy badge */}
        {evaluation && (
          <div
            data-testid="shadowing-result"
            style={{
              background: evaluation.passed ? 'rgba(35, 194, 137, 0.1)' : 'rgba(239, 68, 68, 0.08)',
              border: `1px solid ${evaluation.passed ? 'rgba(35, 194, 137, 0.4)' : 'rgba(239, 68, 68, 0.35)'}`,
              borderRadius: 14,
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {evaluation.passed ? (
                  <CheckCircle2 size={20} color="#23c289" />
                ) : (
                  <AlertCircle size={20} color="#ef4444" />
                )}
                <span style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {evaluation.grade === 'excellent'
                    ? 'Phát âm rất chuẩn!'
                    : evaluation.grade === 'good'
                      ? 'Khá tốt! Luyện thêm chút nữa nhé.'
                      : 'Chưa khớp hoàn toàn — nghe lại và thử lần nữa nhé!'}
                </span>
              </div>

              <span
                style={{
                  padding: '4px 11px',
                  borderRadius: 999,
                  fontSize: 13,
                  fontWeight: 800,
                  background: evaluation.passed ? '#23c289' : '#ef4444',
                  color: '#ffffff',
                }}
              >
                {evaluation.accuracy}%
              </span>
            </div>

            {!evaluation.isSelfCheck && (
              <>
                {Array.isArray(assessment?.words) && assessment.words.length > 0 ? (
                  <div className="viseme-word-chips-row" role="group" aria-label="Chọn từ để xem khẩu hình">
                    {assessment.words.map((w, idx) => (
                      <button
                        key={`${w.word}-${idx}`}
                        type="button"
                        className={`viseme-word-chip is-${w.status || 'ok'} ${selectedWordIdx === idx ? 'is-selected' : ''}`}
                        onClick={() => setSelectedWordIdx(idx)}
                      >
                        <span>{w.word}</span>
                        {w.expected_ipa && <span className="viseme-word-chip-ipa">{w.expected_ipa}</span>}
                      </button>
                    ))}
                  </div>
                ) : evaluation.tokens.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', paddingTop: 4 }}>
                    {evaluation.tokens.map((token, idx) => (
                      <span
                        key={`${token.word}-${idx}`}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 8,
                          fontSize: 14,
                          fontWeight: 700,
                          background:
                            token.status === 'match'
                              ? 'rgba(35, 194, 137, 0.18)'
                              : 'rgba(239, 68, 68, 0.16)',
                          color: token.status === 'match' ? '#16a34a' : '#dc2626',
                          border: `1px solid ${token.status === 'match' ? 'rgba(35, 194, 137, 0.45)' : 'rgba(239, 68, 68, 0.4)'}`,
                        }}
                      >
                        {token.word}
                      </span>
                    ))}
                  </div>
                ) : null}

                {isAssessing && (
                  <div className="viseme-assessing-hint">Đang phân tích âm vị IPA &amp; khẩu hình...</div>
                )}

                {Array.isArray(assessment?.words) && selectedWordIdx !== null && assessment.words[selectedWordIdx] && (
                  <VisemeMouthCard
                    wordResult={assessment.words[selectedWordIdx]}
                    onPlayStart={stopUserPlayback}
                  />
                )}

                {Array.isArray(assessment?.coaching_tips_vi) && assessment.coaching_tips_vi.length > 0 && (
                  <div className="viseme-summary-tips">
                    <div className="viseme-summary-tips-title">Gợi ý cải thiện phát âm</div>
                    <ul>
                      {assessment.coaching_tips_vi.map((tip, idx) => (
                        <li key={idx}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Graceful Fallback for Unsupported Browsers (e.g. Firefox) or Denied Mic */}
        {shouldShowSelfCheck && (
          <div
            data-testid="shadowing-fallback"
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: 12,
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              <Info size={16} color="var(--accent-blue)" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                {!speechSupported
                  ? 'Trình duyệt hiện tại chưa hỗ trợ nhận diện giọng nói tự động (Web Speech API). Hãy bấm "Nghe mẫu" rồi tự đọc to nhại theo và tự đánh giá bên dưới!'
                  : 'Chế độ tự kiểm tra (Self-check): nghe mẫu, đọc to nhại theo và chọn mức độ tự tin của bạn.'}
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleSelfCheck(false)}
                style={{ flex: '1 1 160px', minHeight: 42, fontSize: 13, fontWeight: 700 }}
              >
                ↻ Cần luyện thêm
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleSelfCheck(true)}
                style={{ flex: '1 1 160px', minHeight: 42, fontSize: 13, fontWeight: 700 }}
              >
                ✓ Đã đọc trôi chảy
              </button>
            </div>
          </div>
        )}

        {/* Footer Controls: Prev / Retry / Next */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            borderTop: '1px solid var(--border-color)',
            paddingTop: 14,
          }}
        >
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => handleGoToCard(currentIndex - 1)}
            disabled={currentIndex === 0}
            style={{ minHeight: 42, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <ArrowLeft size={16} />
            <span>Từ trước</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {(evaluation || liveTranscript) && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleRetryCard}
                style={{ minHeight: 42, display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <RotateCw size={15} />
                <span>Thử lại</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleGoToCard(currentIndex + 1)}
              style={{ minHeight: 42, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 18px' }}
            >
              <span>{currentIndex + 1 < effectiveCards.length ? 'Từ tiếp theo' : 'Hoàn thành'}</span>
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
