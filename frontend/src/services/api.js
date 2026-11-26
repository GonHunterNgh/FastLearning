import { getAppSettings } from './storage.js';
import { clearAuthSession, getAuthToken } from './auth.js';
import { createLruCache } from './lruCache.js';
import { toast } from './toast.js';
import { audioEngine } from './audioEngine.js';

let _lastApiExpiredTokenDispatched = null;

function _readCurrentToken() {
  try {
    const t = typeof getAuthToken === 'function' ? getAuthToken() : null;
    if (t) return t;
  } catch (_) {}
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem('quizfast_token_v1') : null;
  } catch (_) {
    return null;
  }
}

// Memo response AI: gõ pause rồi quay lại từ cũ / bộ từ cũ không gọi API thêm lần nữa
const suggestWordMemo = createLruCache(100);
const enrichWordsMemo = createLruCache(50);
// Ký tự NUL tách phần từ/bộ từ khỏi model + api key trong memo key (không thể trùng nội dung do NUL không xuất hiện trong text user)
const AI_MEMO_SEP = String.fromCharCode(0);

// Gắn Bearer token (nếu người dùng đã đăng nhập) cho các request API
export function authHeaders(includeJson = true) {
  const headers = includeJson ? { 'Content-Type': 'application/json' } : {};
  let token = null;
  if (typeof localStorage !== 'undefined') {
    token = localStorage.getItem('quizfast_token_v1');
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  Object.defineProperty(headers, '_sentToken', {
    value: token || null,
    enumerable: false,
    configurable: true,
  });
  return headers;
}

export function handleUnauthorized(res, sentToken = undefined) {
  if (!res || res.status !== 401) return;
  const currentToken = _readCurrentToken();
  // Guest (explicit null) or already rotated/logged-out token -> never kick user
  if (sentToken === null) return;
  if (typeof sentToken === 'string') {
    if (!currentToken || currentToken !== sentToken) return;
  } else if (!currentToken) {
    return;
  }
  const effectiveToken = typeof sentToken === 'string' ? sentToken : currentToken;
  if (_lastApiExpiredTokenDispatched === effectiveToken) return;
  _lastApiExpiredTokenDispatched = effectiveToken;

  const appOwnsClear = typeof window !== 'undefined' && Boolean(window.__qfHasAuthExpiredHandler);
  if (!appOwnsClear) {
    clearAuthSession();
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('auth:expired'));
  }
  toast('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', {
    type: 'error',
    key: 'auth-expired',
  });
}

// Re-export backward-compatible audio operations delegated to deep AudioEngine
export function prewarmAudio() {
  return audioEngine.prewarm();
}

export function stopAudio() {
  return audioEngine.stop();
}

export function playAudio(rawText, customOptions = {}) {
  return audioEngine.play(rawText, customOptions);
}

export function prefetchAudioBatch(rawWords, customOptions = {}) {
  return audioEngine.prefetchAudioBatch(rawWords, customOptions);
}

export function getOrCreateAudioContext() {
  return audioEngine.getOrCreateAudioContext();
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

export async function enqueueQuizletImport(url, autoIpa = true, folderId = null, signal = null, bypassCache = false) {
  const response = await fetch('/api/import-quizlet/enqueue', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      url,
      auto_ipa: Boolean(autoIpa),
      folder_id: folderId || null,
      bypass_cache: Boolean(bypassCache),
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
    headers: authHeaders(false),
    signal,
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Lỗi lấy trạng thái tiến trình' }));
    const errorObj = new Error(err.detail || `Lỗi trạng thái (${response.status})`);
    errorObj.status = response.status;
    throw errorObj;
  }

  return await response.json();
}

// Poll queue job tới terminal, trả về job.result ({title, count, terms}).
// Kháng lỗi 404 do Nginx round-robin giữa 2 workers Uvicorn.
export async function pollQuizletImportUntilDone(jobId, { signal = null, intervalMs = 1500, timeoutMs = 120000 } = {}) {
  const started = Date.now();
  let consecutive404Count = 0;
  const MAX_CONSECUTIVE_404 = 4;

  for (;;) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let st;
    try {
      st = await getQuizletImportStatus(jobId, signal);
      consecutive404Count = 0;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (err.status === 404) {
        consecutive404Count++;
        if (consecutive404Count <= MAX_CONSECUTIVE_404 && (Date.now() - started < timeoutMs)) {
          // Thử lại nếu lệch worker uvicorn
          await new Promise((resolve, reject) => {
            const t = setTimeout(resolve, intervalMs);
            signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
          });
          continue;
        }
      }
      throw err;
    }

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
      headers: authHeaders(false),
    });
    if (!response.ok) return false;
    const data = await response.json();
    return data.success;
  } catch {
    return false;
  }
}

export async function fetchBatchPhonetics(terms, signal, { onProgress } = {}) {
  if (!Array.isArray(terms) || terms.length === 0) return {};

  // Dedupe terms giữ nguyên thứ tự ban đầu
  const uniqueTerms = [];
  const seen = new Set();
  for (const raw of terms) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      uniqueTerms.push(clean);
    }
  }

  if (uniqueTerms.length === 0) return {};

  const CHUNK_SIZE = 50;
  const chunks = [];
  for (let i = 0; i < uniqueTerms.length; i += CHUNK_SIZE) {
    chunks.push(uniqueTerms.slice(i, i + CHUNK_SIZE));
  }

  const resultMap = {};
  let failedCount = 0;
  let aborted = false;

  async function fetchChunkWithRetry(chunk) {
    const doFetch = async () => {
      return await fetch('/api/phonetics/batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ terms: chunk }),
        signal,
      });
    };

    let res;
    try {
      res = await doFetch();
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      await new Promise((r) => setTimeout(r, 500));
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      res = await doFetch();
    }

    if (!res.ok) {
      // Retry 1 lần nếu 5xx hoặc 429
      if (res.status === 429 || res.status >= 500) {
        const retryAfterSec = parseInt(res.headers.get('Retry-After') || '1', 10);
        await new Promise((r) => setTimeout(r, Math.min(Math.max(retryAfterSec, 1), 3) * 1000));
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const retryRes = await doFetch();
        if (retryRes.ok) {
          const data = await retryRes.json();
          return data.phonetics || {};
        }
      }
      throw new Error(`Phonetics server error: ${res.status}`);
    }

    const data = await res.json();
    return data.phonetics || {};
  }

  // Tối đa 2 request song song để không nghẽn connection trên di động
  const CONCURRENCY = 2;
  let activeIndex = 0;
  let completedChunks = 0;

  async function worker() {
    while (activeIndex < chunks.length) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const idx = activeIndex++;
      const currentChunk = chunks[idx];
      try {
        const chunkRes = await fetchChunkWithRetry(currentChunk);
        Object.assign(resultMap, chunkRes);
      } catch (err) {
        if (err.name === 'AbortError') {
          aborted = true;
          throw err;
        }
        failedCount += currentChunk.length;
      } finally {
        if (!aborted) {
          completedChunks += 1;
          if (typeof onProgress === 'function') {
            onProgress(Math.min(100, Math.round((completedChunks / chunks.length) * 100)));
          }
        }
      }
    }
  }

  try {
    const workers = [];
    for (let w = 0; w < Math.min(CONCURRENCY, chunks.length); w++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  } catch (err) {
    if (err.name === 'AbortError') return {};
  }

  if (failedCount > 0 && !aborted) {
    toast(`Không tải được phiên âm cho ${failedCount} từ.`, { type: 'warning', key: 'phonetics' });
  }

  return resultMap;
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
    headers: authHeaders(),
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
      headers: authHeaders(),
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

export async function batchFillExamplesApi(items, options = {}) {
  if (!items || items.length === 0) return { success: true, results: [], failures: [] };
  const settings = getAppSettings();
  const apiKey = options.groqApiKey || options.apiKey || settings.groqApiKey || settings.opencodeApiKey || null;

  const reqHeaders = authHeaders();
  const res = await fetch('/api/ai/batch-fill-examples', {
    method: 'POST',
    headers: reqHeaders,
    signal: options.signal,
    body: JSON.stringify({
      items,
      groq_api_key: apiKey,
      api_key: apiKey,
    }),
  });

  if (res.status === 401) {
    handleUnauthorized(res, reqHeaders._sentToken);
    throw new Error('Phiên đăng nhập đã hết hạn');
  }

  if (res.status === 429 || res.status === 502 || res.status === 503) {
    // Lỗi tạm thời phía AI (rate limit / upstream sập): gắn status + Retry-After
    // để batchExampleRunner retry theo backoff thay vì coi là fail hẳn.
    const errData = await res.json().catch(() => ({}));
    const err = new Error(
      errData.detail ||
        (res.status === 429
          ? 'Quá nhiều yêu cầu đến AI (Rate limit). Vui lòng đợi giây lát.'
          : `Máy chủ AI tạm lỗi (${res.status}). Vui lòng thử lại sau.`)
    );
    err.status = res.status;
    const retryAfterSec = Number(res.headers?.get?.('Retry-After'));
    if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
      err.retryAfterMs = retryAfterSec * 1000;
    }
    throw err;
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || `Lỗi gọi API (${res.status})`);
  }

  return await res.json();
}

export async function parseGoogleSheet(url) {
  if (!url || !url.trim()) {
    throw new Error('Vui lòng nhập link Google Sheet.');
  }

  const res = await fetch('/api/parse-google-sheet', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ url: url.trim() }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi đọc Google Sheet (${res.status})`);
  }

  return await res.json();
}

export async function submitFeedback(payload) {
  const reqHeaders = authHeaders();
  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify(payload),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi khi gửi phản hồi (${res.status})`);
  }

  return await res.json();
}

export async function fetchAdminFeedbacks(statusFilter = '') {
  const url = statusFilter ? `/api/admin/feedbacks?status_filter=${statusFilter}` : '/api/admin/feedbacks';
  const reqHeaders = authHeaders(false);
  const res = await fetch(url, {
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi tải danh sách phản hồi (${res.status})`);
  }

  return await res.json();
}

export async function updateAdminFeedbackStatus(feedbackId, newStatus) {
  const reqHeaders = authHeaders();
  const res = await fetch(`/api/admin/feedbacks/${feedbackId}/status`, {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({ status: newStatus }),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi cập nhật trạng thái (${res.status})`);
  }

  return await res.json();
}

export async function deleteAdminFeedback(feedbackId) {
  const reqHeaders = authHeaders(false);
  const res = await fetch(`/api/admin/feedbacks/${feedbackId}`, {
    method: 'DELETE',
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi xóa phản hồi (${res.status})`);
  }

  return await res.json();
}

// ================= STUDY SCHEDULE APIS =================

export async function fetchTodaySchedules(simulatedDate = null) {
  let url = '/api/schedules/today';
  if (simulatedDate) {
    url += `?date=${encodeURIComponent(simulatedDate)}`;
  }

  const reqHeaders = authHeaders(false);
  const res = await fetch(url, { headers: reqHeaders });
  handleUnauthorized(res, reqHeaders._sentToken);
  if (!res.ok) {
    return [];
  }
  return await res.json();
}

export async function fetchAdminSchedules(classFilter = '') {
  let url = '/api/admin/schedules';
  if (classFilter && classFilter !== 'all') {
    url += `?class_filter=${encodeURIComponent(classFilter)}`;
  }
  const reqHeaders = authHeaders(false);
  const res = await fetch(url, {
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi tải lịch học (${res.status})`);
  }

  return await res.json();
}

export async function createAdminSchedule({ setId, setTitle, className, scheduledDate, note }) {
  const reqHeaders = authHeaders();
  const res = await fetch('/api/admin/schedules', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({
      set_id: setId,
      set_title: setTitle,
      class_name: className,
      scheduled_date: scheduledDate,
      note,
    }),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi tạo lịch học (${res.status})`);
  }

  return await res.json();
}

export async function deleteAdminSchedule(scheduleId) {
  const reqHeaders = authHeaders(false);
  const res = await fetch(`/api/admin/schedules/${scheduleId}`, {
    method: 'DELETE',
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi xóa lịch học (${res.status})`);
  }

  return await res.json();
}

export async function seedMockSchedules(baseDate = null) {
  let url = '/api/admin/schedules/mock-seed';
  if (baseDate) {
    url += `?base_date=${encodeURIComponent(baseDate)}`;
  }
  const reqHeaders = authHeaders(false);
  const res = await fetch(url, {
    method: 'POST',
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi sinh lịch mẫu (${res.status})`);
  }

  return await res.json();
}

export async function clearAllSchedules() {
  const reqHeaders = authHeaders(false);
  const res = await fetch('/api/admin/schedules-clear-all', {
    method: 'DELETE',
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi xóa toàn bộ lịch (${res.status})`);
  }

  return await res.json();
}

export async function sendDueReminders() {
  const reqHeaders = authHeaders(false);
  const res = await fetch('/api/push/send-due-reminders', {
    method: 'POST',
    headers: reqHeaders,
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gửi nhắc học (${res.status})`);
  }

  return await res.json();
}

export async function sendStudentReminder({ userId, title, body }) {
  const reqHeaders = authHeaders();
  const res = await fetch('/api/push/send-student-reminder', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({
      user_id: userId,
      title: title || undefined,
      body: body || undefined,
    }),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gửi nhắc nhở học viên (${res.status})`);
  }

  return await res.json();
}

export async function sendBroadcastReminder({ title, body, targetClass = 'all' }) {
  const reqHeaders = authHeaders();
  const res = await fetch('/api/push/send-broadcast-reminder', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({
      title: title || undefined,
      body: body || undefined,
      target_class: targetClass,
    }),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Lỗi gửi thông báo toàn bộ (${res.status})`);
  }

  return await res.json();
}

export async function updateUserReminderTime(reminderInput) {
  const isList = Array.isArray(reminderInput);
  const timesList = (isList
    ? reminderInput.map((t) => String(t).trim())
    : String(reminderInput || '20:00').split(',').map((t) => t.trim())
  ).filter(Boolean).slice(0, 3);
  const primaryTime = timesList[0] || '20:00';

  const reqHeaders = authHeaders();
  const res = await fetch('/api/auth/reminder-time', {
    method: 'PUT',
    headers: reqHeaders,
    body: JSON.stringify({
      reminder_time: primaryTime,
      reminder_times: timesList,
    }),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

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

  const reqHeaders = authHeaders();
  const res = await fetch('/api/ai/translate-example', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({
      text: clean,
      groq_api_key: groqKey,
    }),
  });
  handleUnauthorized(res, reqHeaders._sentToken);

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
    const res = await fetch('/api/sync/activity', {
      method: 'POST',
      headers: authHeaders(),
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
      signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
    });
    if (!res.ok) {
      console.warn(`[Sync] syncStudyActivity failed with status ${res.status}`);
    }
  } catch (e) {
    console.warn('[Sync] syncStudyActivity network error:', e);
  }
}
