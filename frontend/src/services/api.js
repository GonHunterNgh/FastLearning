import { getAppSettings } from './storage.js';
import { cleanTextForTTS } from './termParser.js';
import { createLruCache } from './lruCache.js';
import { toast } from './toast.js';

// In-memory audio URL cache for instantaneous 0ms playback with LRU eviction
const MAX_AUDIO_BLOB_CACHE_SIZE = 60;
// Cached decoded AudioBuffers for Web Audio API instant playback (LRU, max 60)
const MAX_AUDIO_BUFFER_CACHE_SIZE = 60;

// Registry tracking which audio keys have already requested server-side prefetch (/api/tts/prefetch)
const serverPrefetchedKeys = new Set();
// Flag registry tracking which audio keys have already been prefetched/cached into RAM
const prefetchedCacheKeys = new Set();

// Memo response AI: gõ pause rồi quay lại từ cũ / bộ từ cũ không gọi API thêm lần nữa
const suggestWordMemo = createLruCache(100);
const enrichWordsMemo = createLruCache(50);
// Ký tự NUL tách phần từ/bộ từ khỏi model + api key trong memo key (không thể trùng nội dung do NUL không xuất hiện trong text user)
const AI_MEMO_SEP = String.fromCharCode(0);

const audioBlobCache = createLruCache(MAX_AUDIO_BLOB_CACHE_SIZE, (url, key) => {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch (e) {}
  if (key) {
    prefetchedCacheKeys.delete(key);
  }
});

function setAudioBlobCache(key, url) {
  audioBlobCache.set(key, url);
}

function getAudioBlobCache(key) {
  return audioBlobCache.has(key) ? audioBlobCache.get(key) : null;
}

// In-flight network requests tracking to prevent duplicate concurrent calls
const inFlightAudioPromises = new Map();
// Cached decoded AudioBuffers for Web Audio API instant playback
const audioBufferCache = createLruCache(MAX_AUDIO_BUFFER_CACHE_SIZE);

// Gắn Bearer token (nếu người dùng đã đăng nhập) cho mọi call TTS.
// Backend rate_limit(bypass_authenticated=True) chỉ miễn hạn mức khi có token hợp lệ.
function authHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('quizfast_token_v1');
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

let globalAudioContext = null;
let currentSourceNode = null;
let currentAudioElement = null;

export function getOrCreateAudioContext() {
  if (typeof window === 'undefined') return null;
  if (!globalAudioContext) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      globalAudioContext = new AudioCtx();
    }
  }
  if (globalAudioContext && globalAudioContext.state === 'suspended') {
    globalAudioContext.resume().catch(() => {});
  }
  return globalAudioContext;
}

/**
 * Pre-warm và unlock AudioContext cho iOS Safari & Chrome Mobile.
 * Khi user tương tác hoặc gọi chủ động, resume ctx và phát 1 silent buffer cực ngắn (1 sample)
 * để Web Audio chuyển và giữ trạng thái 'running'.
 */
export function prewarmAudio() {
  if (typeof window === 'undefined') return null;
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return null;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      ctx.resume().catch((err) => {
        console.warn('AudioContext resume failed in prewarm:', err);
      });
    }

    // Phát 1 silent buffer cực ngắn (1 sample tại sampleRate hoặc 22050) để iOS Safari giữ kênh âm thanh ở running
    if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
      const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    }
    return ctx;
  } catch (err) {
    console.warn('Audio prewarm silent buffer failed:', err);
    return null;
  }
}

// User-gesture auto-unlocker for iOS Safari & macOS Safari
if (typeof window !== 'undefined') {
  const unlockAudio = () => {
    try {
      prewarmAudio();
    } catch (e) {}
    if (globalAudioContext && globalAudioContext.state === 'running') {
      window.removeEventListener('click', unlockAudio, true);
      window.removeEventListener('touchstart', unlockAudio, true);
      window.removeEventListener('touchend', unlockAudio, true);
      window.removeEventListener('keydown', unlockAudio, true);
    }
  };
  window.addEventListener('click', unlockAudio, true);
  window.addEventListener('touchstart', unlockAudio, true);
  window.addEventListener('touchend', unlockAudio, true);
  window.addEventListener('keydown', unlockAudio, true);
}

export function stopAudio() {
  if (currentSourceNode) {
    try {
      currentSourceNode.stop();
      currentSourceNode.disconnect();
    } catch (e) {}
    currentSourceNode = null;
  }
  if (currentAudioElement) {
    try {
      currentAudioElement.pause();
      currentAudioElement.currentTime = 0;
    } catch (e) {}
    currentAudioElement = null;
  }
}

export async function playAudio(rawText, customOptions = {}) {
  const text = cleanTextForTTS(rawText);
  if (!text || !text.trim()) return;

  // Immediately wake up or unlock AudioContext during the user's click gesture
  const audioCtx = getOrCreateAudioContext();

  const settings = getAppSettings();
  const voice = customOptions.voice || settings.speechVoice || 'en-GB-SoniaNeural';
  const rate = customOptions.rate || settings.speechRate || '0%';
  const cacheKey = `${text.trim().toLowerCase()}__${voice}__${rate}`;

  // Stop any currently playing audio (both Web Audio and HTML5 Audio)
  if (currentSourceNode) {
    try {
      currentSourceNode.stop();
      currentSourceNode.disconnect();
    } catch (e) {}
    currentSourceNode = null;
  }
  if (currentAudioElement) {
    try {
      currentAudioElement.pause();
      currentAudioElement.currentTime = 0;
    } catch (e) {}
    currentAudioElement = null;
  }

  // 1. Check if we already have decoded AudioBuffer in memory for 0ms Web Audio playback
  if (audioCtx && audioCtx.state === 'running' && audioBufferCache.has(cacheKey)) {
    return new Promise((resolve) => {
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = audioBufferCache.get(cacheKey);
        source.connect(audioCtx.destination);
        currentSourceNode = source;
        source.onended = () => {
          if (currentSourceNode === source) currentSourceNode = null;
          resolve();
        };
        source.start(0);
      } catch (err) {
        console.warn('Web Audio buffer playback failed, will fallback:', err);
        resolve();
      }
    });
  }

  let audioUrl = getAudioBlobCache(cacheKey);

  // 2. If not in blob cache, check if already being fetched in-flight
  if (!audioUrl && inFlightAudioPromises.has(cacheKey)) {
    try {
      audioUrl = await inFlightAudioPromises.get(cacheKey);
    } catch (e) {
      console.warn('In-flight audio wait failed:', e);
    }
  }

  // 3. If still not available, initiate single request and track in inFlightAudioPromises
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
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        if (response.status === 429) {
          toast('Bạn đang học rất nhanh! Vui lòng nghỉ ngơi 30 giây rồi tiếp tục nghe phát âm nhé.', { type: 'warning' });
        }
        const err = await response.json().catch(() => ({ detail: 'Lỗi phát âm' }));
        throw new Error(err.detail || `Lỗi âm thanh (${response.status})`);
      }

      const arrayBuffer = await response.arrayBuffer();

      // If AudioContext is available, decode and store buffer for 100% reliable Safari playback
      let decodedOk = false;
      if (audioCtx) {
        try {
          const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
          audioBufferCache.set(cacheKey, decoded);
          decodedOk = true;
        } catch (decodeErr) {
          console.warn('AudioContext decodeAudioData error:', decodeErr);
        }
      }

      // Chỉ giữ Blob làm fallback khi Web Audio chưa phục vụ được ngay (không có ctx /
      // decode lỗi / ctx suspended). Trường hợp phổ biến (decode xong + ctx running) thì
      // chỉ giữ AudioBuffer, giảm một nửa RAM giữ lại trên mỗi từ.
      let audioUrl = null;
      if (!decodedOk || !audioCtx || audioCtx.state !== 'running') {
        const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
        audioUrl = URL.createObjectURL(blob);
        setAudioBlobCache(cacheKey, audioUrl);
      }
      prefetchedCacheKeys.add(cacheKey);
      return audioUrl;
    })();

    inFlightAudioPromises.set(cacheKey, fetchPromise);

    try {
      audioUrl = await fetchPromise;
    } finally {
      inFlightAudioPromises.delete(cacheKey);
    }
  }

  // Entry chỉ có buffer (không Blob) vẫn đi tiếp tới bước 4
  if (!audioUrl && !(audioCtx && audioBufferCache.has(cacheKey))) return;

  // 4. Try Web Audio first if buffer is ready (immune to Safari autoplay blocks).
  // Nếu ctx bị suspended sau đó (ví dụ tab từng background), thử resume 1 lần trước khi xét.
  if (audioCtx && audioCtx.state !== 'running' && audioBufferCache.has(cacheKey)) {
    try {
      await audioCtx.resume();
    } catch (e) {}
  }
  if (audioCtx && audioCtx.state === 'running' && audioBufferCache.has(cacheKey)) {
    return new Promise((resolve, reject) => {
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = audioBufferCache.get(cacheKey);
        source.connect(audioCtx.destination);
        currentSourceNode = source;
        source.onended = () => {
          if (currentSourceNode === source) currentSourceNode = null;
          resolve();
        };
        source.start(0);
      } catch (err) {
        console.warn('Web Audio playback failed, falling back to HTML5 audio:', err);
        if (audioUrl) {
          fallbackHTML5Play(audioUrl).then(resolve).catch(reject);
        } else {
          reject(err);
        }
      }
    });
  }

  // 5. Fallback to standard HTML5 Audio
  if (!audioUrl) return;
  return fallbackHTML5Play(audioUrl);
}

function fallbackHTML5Play(audioUrl) {
  return new Promise((resolve, reject) => {
    const audio = new Audio(audioUrl);
    currentAudioElement = audio;

    audio.onended = () => {
      if (currentAudioElement === audio) currentAudioElement = null;
      resolve();
    };
    audio.onerror = (e) => {
      console.error('HTML5 Audio playback error event:', e);
      if (currentAudioElement === audio) currentAudioElement = null;
      reject(new Error('HTML5 Audio failed to load media source'));
    };

    audio.play().catch((err) => {
      console.error('HTML5 Audio play() rejected by browser policy or interruption:', err);
      if (currentAudioElement === audio) currentAudioElement = null;
      reject(err);
    });
  });
}

export async function prefetchAudioBatch(rawWords, customOptions = {}) {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return;

  prewarmAudio();

  const settings = getAppSettings();
  const voice = customOptions.voice || settings.speechVoice || 'en-GB-SoniaNeural';
  const rate = customOptions.rate || settings.speechRate || '0%';

  // 1. Chuẩn hóa danh sách từ đầu vào, loại bỏ từ rỗng và trùng lặp trong batch
  const candidateItems = [];
  const seenKeys = new Set();

  for (const raw of rawWords) {
    const text = cleanTextForTTS(raw);
    if (!text || !text.trim()) continue;
    const cleanStr = text.trim();
    const key = `${cleanStr.toLowerCase()}__${voice}__${rate}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      candidateItems.push({ text: cleanStr, key });
    }
  }

  if (candidateItems.length === 0) return;

  // Đánh dấu ngay vào prefetchedCacheKeys để chống gửi trùng lặp giữa các lượt gọi liên tiếp
  candidateItems.forEach((item) => prefetchedCacheKeys.add(item.key));

  // 2. Tách biệt server prefetch: chỉ gọi POST /api/tts/prefetch cho các từ CHƯA từng prefetch trên backend
  const serverWordsToFetch = candidateItems.filter(
    (item) => !serverPrefetchedKeys.has(item.key)
  );

  if (serverWordsToFetch.length > 0) {
    // Đánh dấu serverPrefetchedKeys ngay để chống gửi trùng lặp concurrent
    serverWordsToFetch.forEach((item) => serverPrefetchedKeys.add(item.key));

    const prefetchPayload = {
      words: serverWordsToFetch.map((item) => item.text),
      voice,
      rate,
    };
    if (settings.speechKey) prefetchPayload.speech_key = settings.speechKey;
    if (settings.speechRegion) prefetchPayload.speech_region = settings.speechRegion;

    try {
      const res = await fetch('/api/tts/prefetch', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(prefetchPayload),
      });
      if (!res.ok) {
        throw new Error(`Prefetch failed with status ${res.status}`);
      }
    } catch (err) {
      // Rollback mark server prefetch khi thất bại để lần gọi sau có thể gửi lại
      serverWordsToFetch.forEach((item) => serverPrefetchedKeys.delete(item.key));
      toast('Không tải trước được âm thanh — sẽ tự thử lại khi bạn học từ này.', {
        type: 'info',
        key: 'prefetch',
      });
      return;
    }
  }

  // 3. Nạp vào RAM (audioBlobCache và audioBufferCache) cho tối đa 10 từ của cửa sổ trượt
  const windowWords = candidateItems.slice(0, 10);
  const audioCtx = getOrCreateAudioContext();

  for (const item of windowWords) {
    const cacheKey = item.key;
    const inRam = audioBlobCache.has(cacheKey) || (audioCtx && audioBufferCache.has(cacheKey));
    if (!inRam && !inFlightAudioPromises.has(cacheKey)) {
      const itemPayload = { text: item.text, voice, rate };
      if (settings.speechKey) itemPayload.speech_key = settings.speechKey;
      if (settings.speechRegion) itemPayload.speech_region = settings.speechRegion;

      const fetchPromise = (async () => {
        try {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify(itemPayload),
          });
          if (!res.ok) return null;

          const arrayBuffer = await res.arrayBuffer();

          // Giải mã vào AudioBuffer nếu AudioContext khả dụng
          if (audioCtx) {
            try {
              const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
              audioBufferCache.set(cacheKey, decoded);
            } catch (decodeErr) {
              console.warn('AudioContext decodeAudioData in prefetch error:', decodeErr);
            }
          }

          // Luôn lưu vào audioBlobCache để sẵn sàng phát qua HTML5 audio hoặc Web Audio
          const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
          const url = URL.createObjectURL(blob);
          setAudioBlobCache(cacheKey, url);
          prefetchedCacheKeys.add(cacheKey);
          return url;
        } catch (e) {
          console.warn('Prefetch item RAM load failed:', e);
          return null;
        } finally {
          inFlightAudioPromises.delete(cacheKey);
        }
      })();

      inFlightAudioPromises.set(cacheKey, fetchPromise);
    }
  }
}



export async function enrichWords(words, customApiKey = null, customModel = null) {
  const settings = getAppSettings();
  const apiKey = customApiKey || settings.groqApiKey || settings.opencodeApiKey || null;
  const model = customModel || settings.groqModel || settings.opencodeModel || 'llama-3.3-70b-versatile';

  const memoKey = words.map((w) => String(w).trim().toLowerCase()).join('|')
    + AI_MEMO_SEP + model + AI_MEMO_SEP + (apiKey ?? '');
  if (enrichWordsMemo.has(memoKey)) return enrichWordsMemo.get(memoKey);

  const response = await fetch('/api/ai/enrich', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      words,
      api_key: apiKey,
      groq_api_key: apiKey,
      model,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi khi kết nối Trợ lý AI' }));
    throw new Error(err.detail || `Lỗi AI (${response.status})`);
  }

  const data = await response.json();
  const cards = data.cards || [];
  enrichWordsMemo.set(memoKey, cards);
  return cards;
}

export async function enqueueQuizletImport(url, autoIpa = true, folderId = null, signal = null) {
  const response = await fetch('/api/import-quizlet/enqueue', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      url,
      auto_ipa: Boolean(autoIpa),
      folder_id: folderId || null,
    }),
    signal,
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi thêm vào hàng đợi Quizlet' }));
    throw new Error(err.detail || `Lỗi hàng đợi Quizlet (${response.status})`);
  }

  return await response.json();
}

export async function getQuizletImportStatus(jobId, signal = null) {
  const response = await fetch(`/api/import-quizlet/status/${jobId}`, {
    method: 'GET',
    signal,
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi lấy trạng thái tiến trình' }));
    throw new Error(err.detail || `Lỗi trạng thái (${response.status})`);
  }

  return await response.json();
}

// Poll queue job tới terminal, trả về job.result ({title, count, terms}).
export async function pollQuizletImportUntilDone(jobId, { signal = null, intervalMs = 1500, timeoutMs = 120000 } = {}) {
  const started = Date.now();
  for (;;) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const st = await getQuizletImportStatus(jobId, signal);
    if (st.status === 'completed') return st.result || {};
    if (st.status === 'failed' || st.status === 'cancelled') throw new Error(st.error || 'Nhập Quizlet thất bại.');
    if (Date.now() - started > timeoutMs) throw new Error('Hết thời gian chờ Quizlet.');
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, intervalMs);
      signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
  }
}

export async function cancelQuizletImport(jobId) {
  try {
    const response = await fetch(`/api/import-quizlet/cancel/${jobId}`, {
      method: 'POST',
    });
    if (!response.ok) return false;
    const data = await response.json();
    return data.success;
  } catch {
    return false;
  }
}

export async function fetchBatchPhonetics(terms, signal) {
  if (!Array.isArray(terms) || terms.length === 0) return {};
  try {
    const res = await fetch('/api/phonetics/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ terms }),
      signal,
    });
    if (!res.ok) return {};
    const data = await res.json();
    return data.phonetics || {};
  } catch (e) {
    if (e.name === 'AbortError') return {};
    toast('Không tải được phiên âm từ máy chủ. Kiểm tra kết nối mạng.', { type: 'error', key: 'phonetics' });
    return {};
  }
}

export async function suggestWord(word) {
  if (!word || !word.trim()) return null;
  const settings = getAppSettings();
  const apiKey = settings.groqApiKey || settings.opencodeApiKey || null;
  const model = settings.groqModel || settings.opencodeModel || '';
  const memoKey = word.trim().toLowerCase() + AI_MEMO_SEP + model + AI_MEMO_SEP + (apiKey ?? '');
  if (suggestWordMemo.has(memoKey)) return suggestWordMemo.get(memoKey);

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
  const suggestion = data.suggestion || null;
  if (suggestion) suggestWordMemo.set(memoKey, suggestion);
  return suggestion;
}

export async function generateSenseExamples(word, senses) {
  if (!word || !senses || senses.length === 0) return [];
  const settings = getAppSettings();
  const apiKey = settings.groqApiKey || settings.opencodeApiKey || null;

  try {
    const res = await fetch('/api/ai/sense-examples', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        word: word.trim(),
        senses: senses.map((s, idx) => ({
          id: s.id || `sense-${idx}`,
          pos: s.pos || '',
          definition: s.definition || '',
        })),
        groq_api_key: apiKey,
        api_key: apiKey,
      }),
    });

    if (!res.ok) return [];
    const data = await res.json();
    return data.examples || [];
  } catch (err) {
    console.warn('generateSenseExamples failed:', err);
    return [];
  }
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

export async function submitFeedback(payload) {
  const token = localStorage.getItem('quizfast_token_v1');
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi khi gửi phản hồi (${res.status})`);
  }

  return await res.json();
}

export async function fetchAdminFeedbacks(statusFilter = '') {
  const token = localStorage.getItem('quizfast_token_v1');
  const url = statusFilter ? `/api/admin/feedbacks?status_filter=${statusFilter}` : '/api/admin/feedbacks';
  const res = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi tải danh sách phản hồi (${res.status})`);
  }

  return await res.json();
}

export async function updateAdminFeedbackStatus(feedbackId, newStatus) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch(`/api/admin/feedbacks/${feedbackId}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({ status: newStatus }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi cập nhật trạng thái (${res.status})`);
  }

  return await res.json();
}

export async function deleteAdminFeedback(feedbackId) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch(`/api/admin/feedbacks/${feedbackId}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi xóa phản hồi (${res.status})`);
  }

  return await res.json();
}

// ================= STUDY SCHEDULE APIS =================

export async function fetchTodaySchedules(simulatedDate = null) {
  const token = localStorage.getItem('quizfast_token_v1');
  let url = '/api/schedules/today';
  if (simulatedDate) {
    url += `?date=${encodeURIComponent(simulatedDate)}`;
  }
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    return [];
  }
  return await res.json();
}

export async function fetchAdminSchedules(classFilter = '') {
  const token = localStorage.getItem('quizfast_token_v1');
  let url = '/api/admin/schedules';
  if (classFilter && classFilter !== 'all') {
    url += `?class_filter=${encodeURIComponent(classFilter)}`;
  }
  const res = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi tải lịch học (${res.status})`);
  }

  return await res.json();
}

export async function createAdminSchedule({ setId, setTitle, className, scheduledDate, note }) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch('/api/admin/schedules', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({
      set_id: setId,
      set_title: setTitle,
      class_name: className,
      scheduled_date: scheduledDate,
      note,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi tạo lịch học (${res.status})`);
  }

  return await res.json();
}

export async function deleteAdminSchedule(scheduleId) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch(`/api/admin/schedules/${scheduleId}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi xóa lịch học (${res.status})`);
  }

  return await res.json();
}

export async function seedMockSchedules(baseDate = null) {
  const token = localStorage.getItem('quizfast_token_v1');
  let url = '/api/admin/schedules/mock-seed';
  if (baseDate) {
    url += `?base_date=${encodeURIComponent(baseDate)}`;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi sinh lịch mẫu (${res.status})`);
  }

  return await res.json();
}

export async function clearAllSchedules() {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch('/api/admin/schedules-clear-all', {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi xóa toàn bộ lịch (${res.status})`);
  }

  return await res.json();
}

export async function sendDueReminders() {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch('/api/push/send-due-reminders', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gửi nhắc học (${res.status})`);
  }

  return await res.json();
}

export async function sendStudentReminder({ userId, title, body }) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch('/api/push/send-student-reminder', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({
      user_id: userId,
      title: title || undefined,
      body: body || undefined,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gửi nhắc nhở học viên (${res.status})`);
  }

  return await res.json();
}

export async function sendBroadcastReminder({ title, body, targetClass = 'all' }) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch('/api/push/send-broadcast-reminder', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: title || undefined,
      body: body || undefined,
      target_class: targetClass,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gửi thông báo toàn bộ (${res.status})`);
  }

  return await res.json();
}

export async function updateUserReminderTime(reminderTime) {
  const token = localStorage.getItem('quizfast_token_v1');
  const res = await fetch('/api/auth/reminder-time', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({ reminder_time: reminderTime }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi cập nhật giờ nhắc học (${res.status})`);
  }

  return await res.json();
}

export async function translateExample(text, customApiKey = null) {
  const clean = (text || '').trim();
  if (!clean) {
    throw new Error('Văn bản cần dịch không được để trống.');
  }

  const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
  const groqKey =
    customApiKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('quizlet_groq_api_key') : null) ||
    settings.groqApiKey ||
    null;

  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('quizfast_token_v1') : null;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch('/api/ai/translate-example', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      text: clean,
      groq_api_key: groqKey,
    }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || 'Không thể dịch câu ví dụ lúc này.');
  }

  const data = await res.json();
  return data.translated_text || '';
}

export async function syncStudyActivity({
  date,
  cards_studied = 0,
  reviews_count = 0,
  correct_count = 0,
  incorrect_count = 0,
  tts_count = 0,
  ai_count = 0,
  study_seconds = 0,
}) {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('quizfast_token_v1') : null;
  if (!token) return;
  try {
    await fetch('/api/sync/activity', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        date,
        cards_studied,
        reviews_count,
        correct_count,
        incorrect_count,
        tts_count,
        ai_count,
        study_seconds,
      }),
    });
  } catch (e) {
    // Non-blocking silently
  }
}
