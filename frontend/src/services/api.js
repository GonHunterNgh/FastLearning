import { getAppSettings } from './storage.js';
import { cleanTextForTTS } from './termParser.js';

// In-memory audio URL cache for instantaneous 0ms playback with LRU eviction
const MAX_AUDIO_BLOB_CACHE_SIZE = 60;
const audioBlobCache = new Map();

function setAudioBlobCache(key, url) {
  if (audioBlobCache.has(key)) {
    const oldUrl = audioBlobCache.get(key);
    if (oldUrl && oldUrl !== url) {
      try {
        URL.revokeObjectURL(oldUrl);
      } catch (e) {}
    }
    audioBlobCache.delete(key);
  } else if (audioBlobCache.size >= MAX_AUDIO_BLOB_CACHE_SIZE) {
    const oldestKey = audioBlobCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = audioBlobCache.get(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch (e) {}
      }
      audioBlobCache.delete(oldestKey);
    }
  }
  audioBlobCache.set(key, url);
}

function getAudioBlobCache(key) {
  if (!audioBlobCache.has(key)) return null;
  const url = audioBlobCache.get(key);
  audioBlobCache.delete(key);
  audioBlobCache.set(key, url);
  return url;
}

// In-flight network requests tracking to prevent duplicate concurrent calls
const inFlightAudioPromises = new Map();
// Flag registry tracking which audio keys have already been prefetched/cached
const prefetchedCacheKeys = new Set();
let currentAudioElement = null;

export async function playAudio(rawText, customOptions = {}) {
  const text = cleanTextForTTS(rawText);
  if (!text || !text.trim()) return;

  const settings = getAppSettings();
  const voice = customOptions.voice || settings.speechVoice || 'en-GB-SoniaNeural';
  const rate = customOptions.rate || settings.speechRate || '0%';
  const cacheKey = `${text.trim().toLowerCase()}__${voice}__${rate}`;

  // Stop any currently playing audio
  if (currentAudioElement) {
    try {
      currentAudioElement.pause();
      currentAudioElement.currentTime = 0;
    } catch (e) {}
  }

  let audioUrl = getAudioBlobCache(cacheKey);

  // 1. If not in blob cache, check if already being fetched in-flight
  if (!audioUrl && inFlightAudioPromises.has(cacheKey)) {
    try {
      audioUrl = await inFlightAudioPromises.get(cacheKey);
    } catch (e) {
      console.warn('In-flight audio wait failed:', e);
    }
  }

  // 2. If still not available, initiate single request and track in inFlightAudioPromises
  if (!audioUrl) {
    const fetchPromise = (async () => {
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
      const url = URL.createObjectURL(blob);
      setAudioBlobCache(cacheKey, url);
      prefetchedCacheKeys.add(cacheKey);
      return url;
    })();

    inFlightAudioPromises.set(cacheKey, fetchPromise);

    try {
      audioUrl = await fetchPromise;
    } finally {
      inFlightAudioPromises.delete(cacheKey);
    }
  }

  if (!audioUrl) return;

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

  const settings = getAppSettings();
  const voice = customOptions.voice || settings.speechVoice || 'en-GB-SoniaNeural';
  const rate = customOptions.rate || settings.speechRate || '0%';

  // Clean words and filter out words that are ALREADY cached or prefetched in this session
  const wordsToFetch = rawWords
    .map((w) => cleanTextForTTS(w))
    .filter((w) => {
      if (!w || !w.trim()) return false;
      const key = `${w.trim().toLowerCase()}__${voice}__${rate}`;
      return !prefetchedCacheKeys.has(key) && !audioBlobCache.has(key);
    });

  // If all words are already prefetched/cached, DO NOT make any redundant network call!
  if (wordsToFetch.length === 0) {
    return;
  }

  // Mark all candidate words in flag registry immediately to prevent concurrent duplicate calls
  wordsToFetch.forEach((w) => {
    prefetchedCacheKeys.add(`${w.trim().toLowerCase()}__${voice}__${rate}`);
  });

  try {
    // 1. Trigger background prefetch into backend disk cache
    await fetch('/api/tts/prefetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        words: wordsToFetch,
        voice,
        rate,
      }),
    });

    // 2. Also prefetch first 3 words directly into frontend RAM blob cache
    const headWords = wordsToFetch.slice(0, 3);
    for (const w of headWords) {
      const cacheKey = `${w.trim().toLowerCase()}__${voice}__${rate}`;
      if (!audioBlobCache.has(cacheKey) && !inFlightAudioPromises.has(cacheKey)) {
        const fetchPromise = fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: w, voice, rate }),
        })
          .then((res) => (res.ok ? res.blob() : null))
          .then((blob) => {
            if (blob) {
              const url = URL.createObjectURL(blob);
              setAudioBlobCache(cacheKey, url);
              return url;
            }
            return null;
          })
          .catch(() => null)
          .finally(() => {
            inFlightAudioPromises.delete(cacheKey);
          });

        inFlightAudioPromises.set(cacheKey, fetchPromise);
      }
    }
  } catch (err) {
    console.warn('Prefetch audio batch warning:', err);
  }
}



export async function enrichWords(words, customApiKey = null, customModel = null) {
  const settings = getAppSettings();
  const apiKey = customApiKey || settings.groqApiKey || settings.opencodeApiKey || null;
  const model = customModel || settings.groqModel || settings.opencodeModel || 'llama-3.3-70b-versatile';

  const response = await fetch('/api/ai/enrich', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      words,
      api_key: apiKey,
      groq_api_key: apiKey,
      model,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi gọi AI Groq Cloud' }));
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

export async function fetchBatchPhonetics(terms) {
  if (!Array.isArray(terms) || terms.length === 0) return {};
  try {
    const res = await fetch('/api/phonetics/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ terms }),
    });
    if (!res.ok) return {};
    const data = await res.json();
    return data.phonetics || {};
  } catch (e) {
    console.error('Error fetching batch phonetics:', e);
    return {};
  }
}

export async function suggestWord(word) {
  if (!word || !word.trim()) return null;
  const settings = getAppSettings();
  const apiKey = settings.groqApiKey || settings.opencodeApiKey || null;

  const res = await fetch('/api/ai/suggest', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      word: word.trim(),
      groq_api_key: apiKey,
      api_key: apiKey,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gợi ý từ (${res.status})`);
  }

  const data = await res.json();
  return data.suggestion || null;
}

export async function parseGoogleSheet(url) {
  if (!url || !url.trim()) {
    throw new Error('Vui lòng nhập link Google Sheet.');
  }

  const res = await fetch('/api/parse-google-sheet', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url: url.trim() }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi đọc Google Sheet (${res.status})`);
  }

  return await res.json();
}


