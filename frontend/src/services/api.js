import { getAppSettings } from './storage';
import { cleanTextForTTS } from './termParser';

// In-memory audio URL cache for instantaneous 0ms playback
const audioBlobCache = new Map();
let currentAudioElement = null;

export async function playAudio(rawText, customOptions = {}) {
  const text = cleanTextForTTS(rawText);
  if (!text || !text.trim()) return;

  const settings = getAppSettings();
  const voice = customOptions.voice || settings.speechVoice || 'en-US-JennyNeural';
  const rate = customOptions.rate || settings.speechRate || '0%';
  const cacheKey = `${text.trim().toLowerCase()}__${voice}__${rate}`;

  // Stop any currently playing audio
  if (currentAudioElement) {
    try {
      currentAudioElement.pause();
      currentAudioElement.currentTime = 0;
    } catch (e) {}
  }

  let audioUrl = audioBlobCache.get(cacheKey);

  if (!audioUrl) {
    const payload = {
      text: text.trim(),
      voice,
      rate,
    };

    if (settings.speechKey) {
      payload.speech_key = settings.speechKey;
    }
    if (settings.speechRegion) {
      payload.speech_region = settings.speechRegion;
    }

    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({ detail: 'Lỗi phát âm' }));
      throw new Error(err.detail || `Lỗi âm thanh (${response.status})`);
    }

    const blob = await response.blob();
    audioUrl = URL.createObjectURL(blob);
    audioBlobCache.set(cacheKey, audioUrl);
  }

  return new Promise((resolve, reject) => {
    const audio = new Audio(audioUrl);
    currentAudioElement = audio;

    audio.onended = () => {
      resolve();
    };
    audio.onerror = (e) => {
      reject(e);
    };

    audio.play().catch((err) => {
      // Browser autoplay policy might reject if no user interaction yet
      console.warn('Audio play was interrupted or disallowed:', err);
      resolve();
    });
  });
}

export async function prefetchAudioBatch(rawWords, customOptions = {}) {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return;

  // Clean words before prefetching
  const words = rawWords
    .map((w) => cleanTextForTTS(w))
    .filter((w) => w && w.trim().length > 0);

  if (words.length === 0) return;

  const settings = getAppSettings();
  const voice = customOptions.voice || settings.speechVoice || 'en-US-Nova:DragonHDLatestNeural';
  const rate = customOptions.rate || settings.speechRate || '0%';

  try {
    // 1. Trigger background prefetch into backend disk cache
    await fetch('/api/tts/prefetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        words,
        voice,
        rate,
      }),
    });

    // 2. Also prefetch first 3 words directly into frontend RAM blob cache
    const headWords = words.slice(0, 3);
    for (const w of headWords) {
      const cacheKey = `${w.trim().toLowerCase()}__${voice}__${rate}`;
      if (!audioBlobCache.has(cacheKey)) {
        fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: w, voice, rate }),
        })
          .then((res) => (res.ok ? res.blob() : null))
          .then((blob) => {
            if (blob) {
              const url = URL.createObjectURL(blob);
              audioBlobCache.set(cacheKey, url);
            }
          })
          .catch(() => {});
      }
    }
  } catch (err) {
    console.warn('Prefetch audio batch warning:', err);
  }
}


export async function enrichWords(words, customApiKey = null, customModel = null) {
  const settings = getAppSettings();
  const apiKey = customApiKey || settings.opencodeApiKey || null;
  const model = customModel || settings.opencodeModel || 'zen-default';

  const response = await fetch('/api/ai/enrich', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      words,
      api_key: apiKey,
      model,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi gọi AI OpenCode Zen' }));
    throw new Error(err.detail || `Lỗi AI (${response.status})`);
  }

  const data = await response.json();
  return data.cards || [];
}

export async function scrapeQuizlet(url) {
  const response = await fetch('/api/scrape-quizlet', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi cào dữ liệu Quizlet' }));
    throw new Error(err.detail || `Lỗi cào Quizlet (${response.status})`);
  }

  return await response.json();
}

export async function fetchServerConfig() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) return await res.json();
  } catch (e) {
    console.error('Could not fetch server config', e);
  }
  return null;
}
