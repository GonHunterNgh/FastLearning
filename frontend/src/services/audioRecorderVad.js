/**
 * AudioRecorder + RMS Voice Activity Detection (VAD)
 * Cleanly inspired by MIT OpenPronounce AudioRecorder.
 * Auto-picks a supported MIME type (incl. audio/mp4 for iOS Safari),
 * starts timers strictly inside mediaRecorder.onstart so leading speech
 * is never clipped, detects silence after speech via AnalyserNode RMS,
 * and cleans up tracks, AudioContext, timers, and blob URLs reliably.
 */

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

export function pickSupportedAudioMimeType(
  MediaRecorderCtor = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null
) {
  if (!MediaRecorderCtor) return '';
  if (typeof MediaRecorderCtor.isTypeSupported !== 'function') return '';
  for (const mime of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorderCtor.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore probe errors on restricted browsers
    }
  }
  return '';
}

export function isAudioRecorderSupported(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  const hasMedia = Boolean(win.navigator?.mediaDevices?.getUserMedia);
  const hasRecorder = typeof win.MediaRecorder === 'function';
  return hasMedia && hasRecorder;
}

/**
 * Compute normalized mic volume level (0..100) from AnalyserNode time-domain bytes (centered at 128).
 */
export function computeRmsLevel(samples) {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const centered = (samples[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  // Scale typical speech RMS (~0.02..0.28) smoothly into 0..100
  return Math.max(0, Math.min(100, Math.round(rms * 320)));
}

export function revokeRecordingUrl(
  url,
  revokeFn = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
    ? (u) => URL.revokeObjectURL(u)
    : null
) {
  if (!url || typeof url !== 'string') return;
  if (typeof revokeFn !== 'function') return;
  try {
    revokeFn(url);
  } catch {
    // Ignore revoke errors on already-released URLs
  }
}

export function createAudioRecorderVad(options = {}) {
  const {
    onStart,
    onLevel,
    onSpeechStart,
    onSilenceStop,
    onComplete,
    onError,
    speechThreshold = 10,
    silenceMs = 1800,
    maxDurationMs = 20000,
    fftSize = 256,
    getUserMedia = (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    MediaRecorderCtor = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null,
    AudioContextCtor = typeof window !== 'undefined'
      ? (window.AudioContext || window.webkitAudioContext || null)
      : null,
    now = () => Date.now(),
    raf = typeof requestAnimationFrame === 'function'
      ? (cb) => requestAnimationFrame(cb)
      : (cb) => setTimeout(cb, 50),
    caf = typeof cancelAnimationFrame === 'function'
      ? (id) => cancelAnimationFrame(id)
      : (id) => clearTimeout(id),
    createObjectURL = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? (blob) => URL.createObjectURL(blob)
      : () => '',
    revokeObjectURL = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
      ? (url) => URL.revokeObjectURL(url)
      : () => {},
  } = options;

  let stream = null;
  let recorder = null;
  let audioCtx = null;
  let analyser = null;
  let sourceNode = null;
  let dataArray = null;
  let rafId = null;
  let maxTimerId = null;
  let chunks = [];
  let active = false;
  let state = 'idle'; // 'idle' | 'starting' | 'recording' | 'stopping' | 'stopped'
  let stopRequested = false;
  let cancelled = false;
  let disposed = false;
  let hasSpoken = false;
  let startedAt = 0;
  let lastSpeechAt = 0;
  let lastRecording = null;
  let selectedMimeType = '';
  let stopPromise = null;
  let resolveStop = null;

  const settleStopPromise = (result) => {
    const resolver = resolveStop;
    resolveStop = null;
    stopPromise = null;
    if (resolver) {
      resolver(result);
    }
  };

  const stopMonitor = () => {
    if (rafId !== null) {
      caf(rafId);
      rafId = null;
    }
    if (maxTimerId !== null) {
      clearTimeout(maxTimerId);
      maxTimerId = null;
    }
  };

  const releaseHardware = () => {
    stopMonitor();
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {}
      sourceNode = null;
    }
    analyser = null;
    dataArray = null;
    if (audioCtx) {
      try {
        audioCtx.close?.();
      } catch {}
      audioCtx = null;
    }
    if (stream) {
      try {
        for (const track of stream.getTracks?.() || []) {
          track.stop?.();
        }
      } catch {}
      stream = null;
    }
  };

  const releaseLastRecording = () => {
    if (lastRecording?.url) {
      revokeRecordingUrl(lastRecording.url, revokeObjectURL);
    }
    lastRecording = null;
  };

  const monitorLoop = () => {
    if (!active || cancelled || disposed || !analyser || !dataArray) return;
    analyser.getByteTimeDomainData(dataArray);
    const level = computeRmsLevel(dataArray);
    onLevel?.(level);

    const ts = now();
    if (level > speechThreshold) {
      if (!hasSpoken) {
        hasSpoken = true;
        onSpeechStart?.(level);
      }
      lastSpeechAt = ts;
    } else if (hasSpoken && lastSpeechAt > 0 && ts - lastSpeechAt >= silenceMs) {
      onSilenceStop?.({ durationMs: Math.max(0, ts - startedAt), silenceMs });
      stop();
      return;
    }

    rafId = raf(monitorLoop);
  };

  const finalizeRecording = () => {
    const durationMs = startedAt > 0 ? Math.max(0, now() - startedAt) : 0;
    const mimeType = selectedMimeType || recorder?.mimeType || chunks[0]?.type || 'audio/webm';
    const localChunks = chunks;
    chunks = [];
    active = false;
    state = 'stopped';
    recorder = null;
    releaseHardware();

    if (cancelled || disposed || localChunks.length === 0) {
      onLevel?.(0);
      settleStopPromise(null);
      return;
    }

    const blob = new Blob(localChunks, { type: mimeType });
    if (lastRecording?.url) {
      revokeRecordingUrl(lastRecording.url, revokeObjectURL);
    }
    const url = createObjectURL(blob);
    lastRecording = { blob, url, mimeType, durationMs };
    onLevel?.(0);
    onComplete?.(lastRecording);
    settleStopPromise(lastRecording);
  };

  async function start() {
    if (disposed) return false;
    if (active || state === 'starting' || state === 'recording') return true;
    if (!MediaRecorderCtor || typeof getUserMedia !== 'function') {
      state = 'stopped';
      onError?.(new Error('MediaRecorder is unavailable on this browser.'));
      return false;
    }

    cancelled = false;
    stopRequested = false;
    state = 'starting';
    hasSpoken = false;
    startedAt = 0;
    lastSpeechAt = 0;
    chunks = [];
    releaseLastRecording();

    try {
      stream = await getUserMedia({ audio: true });
    } catch (err) {
      state = 'stopped';
      releaseHardware();
      settleStopPromise(null);
      onError?.(err);
      return false;
    }

    if (cancelled || disposed || stopRequested) {
      state = 'stopped';
      releaseHardware();
      settleStopPromise(null);
      return false;
    }

    selectedMimeType = pickSupportedAudioMimeType(MediaRecorderCtor);
    try {
      recorder = selectedMimeType
        ? new MediaRecorderCtor(stream, { mimeType: selectedMimeType })
        : new MediaRecorderCtor(stream);
    } catch {
      try {
        selectedMimeType = '';
        recorder = new MediaRecorderCtor(stream);
      } catch (err) {
        state = 'stopped';
        releaseHardware();
        settleStopPromise(null);
        onError?.(err);
        return false;
      }
    }

    if (cancelled || disposed || stopRequested) {
      recorder = null;
      state = 'stopped';
      releaseHardware();
      settleStopPromise(null);
      return false;
    }

    if (AudioContextCtor) {
      try {
        audioCtx = new AudioContextCtor();
        if (audioCtx.state === 'suspended') {
          audioCtx.resume?.().catch?.(() => {});
        }
        sourceNode = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = fftSize;
        sourceNode.connect(analyser);
        dataArray = new Uint8Array(analyser.frequencyBinCount);
      } catch {
        // VAD degrades gracefully if Web Audio fails; manual stop still works
        analyser = null;
        dataArray = null;
      }
    }

    recorder.ondataavailable = (event) => {
      if (event?.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onerror = (event) => {
      const err = event?.error || new Error('Audio recording failed.');
      active = false;
      state = 'stopped';
      recorder = null;
      releaseHardware();
      settleStopPromise(null);
      onError?.(err);
    };

    recorder.onstop = finalizeRecording;

    // Start timers & VAD ONLY inside onstart so leading speech is never clipped
    recorder.onstart = () => {
      if (cancelled || disposed || stopRequested) {
        stop();
        return;
      }
      active = true;
      state = 'recording';
      startedAt = now();
      lastSpeechAt = 0;
      onStart?.();

      if (maxDurationMs > 0) {
        maxTimerId = setTimeout(() => {
          if (active) stop();
        }, maxDurationMs);
      }

      if (analyser && dataArray) {
        rafId = raf(monitorLoop);
      }
    };

    try {
      recorder.start();
      return true;
    } catch (err) {
      active = false;
      state = 'stopped';
      recorder = null;
      releaseHardware();
      settleStopPromise(null);
      onError?.(err);
      return false;
    }
  }

  function stop() {
    stopRequested = true;
    stopMonitor();

    if (state === 'stopping' && stopPromise) {
      return stopPromise;
    }

    if (!recorder) {
      active = false;
      if (state === 'starting') {
        state = 'stopped';
      } else if (state !== 'idle' && state !== 'stopped') {
        state = 'stopped';
      }
      releaseHardware();
      settleStopPromise(null);
      return Promise.resolve(cancelled || disposed ? null : lastRecording);
    }

    try {
      if (recorder.state && recorder.state !== 'inactive') {
        state = 'stopping';
        if (!stopPromise) {
          stopPromise = new Promise((resolve) => {
            resolveStop = resolve;
          });
        }
        const pending = stopPromise;
        recorder.stop();
        return pending;
      }
      active = false;
      state = 'stopped';
      recorder = null;
      releaseHardware();
      settleStopPromise(null);
      return Promise.resolve(cancelled || disposed ? null : lastRecording);
    } catch {
      active = false;
      state = 'stopped';
      recorder = null;
      releaseHardware();
      settleStopPromise(null);
      return Promise.resolve(null);
    }
  }

  function cancel() {
    cancelled = true;
    stopRequested = true;
    stopMonitor();
    if (recorder) {
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onstart = null;
        if (recorder.state && recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {}
      recorder = null;
    }
    chunks = [];
    active = false;
    state = 'stopped';
    releaseHardware();
    onLevel?.(0);
    settleStopPromise(null);
  }

  function dispose() {
    disposed = true;
    cancel();
    releaseLastRecording();
  }

  return {
    start,
    stop,
    cancel,
    dispose,
    isRecording: () => active,
    getState: () => state,
    getLastRecording: () => lastRecording,
    getMimeType: () => selectedMimeType,
  };
}
