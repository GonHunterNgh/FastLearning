import { batchFillExamplesApi } from './api.js';
import { parseCardTerm } from './termParser.js';

// Backend tự chia sub-chunk 15 từ cho mỗi lần gọi AI, nghỉ nhịp và tự retry
// trong CÙNG một request (xem BATCH_SUBCHUNK_SIZE ở backend/services/ai_service.py),
// nên frontend chỉ cần gửi gộp theo trần của API: cả bộ (tối đa 50 từ) trong
// 1 request duy nhất — user bấm tạo đúng 1 lần, không còn cảnh bấm lại giữa chừng.
export const MAX_ITEMS_PER_REQUEST = 50;
export const CHUNK_SIZE = MAX_ITEMS_PER_REQUEST; // tên cũ, giữ làm alias

// Kích thước mỗi request khi chạy realtime: nhỏ hơn trần API để kết quả về
// từng đợt ~10 từ, giao diện áp dụng ngay từng đợt thay vì chờ cả bộ 50 từ.
export const APPLY_CHUNK_SIZE = 10;

// Kích thước chunk nhỏ hơn cho lượt cứu các từ bị sót (partial failure)
export const RECOVERY_CHUNK_SIZE = 5;

// Nghỉ nhịp giữa các request (chỉ còn gặp khi bộ > 50 từ phải gửi nhiều request).
export const CHUNK_DELAY_MS = 1500;

// Backoff khi AI trả lỗi tạm thời (429/502/503): tổng nhịp chờ ~50s, đủ phủ một
// cửa sổ tokens/phút hồi lại. Trước đây chỉ chờ 2.5s -> 5s rồi bỏ cuộc và báo
// "thành công 0 từ", user phải tự canh 15-40s bấm lại bằng tay.
export const RETRY_DELAYS_MS = [5000, 15000, 30000];

function isRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function sleepWithAbort(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Thao tác đã bị hủy.', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('Thao tác đã bị hủy.', 'AbortError'));
        },
        { once: true }
      );
    }
  });
}

/**
 * Executes batch generation of English examples + Vietnamese translations for cards
 * missing examples. Sends up to MAX_ITEMS_PER_REQUEST items per request (the backend
 * sub-chunks AI calls at 15 and retries internally), handles 429/502 backoff at the
 * request level as a safety net, and provides non-destructive patching + full undo
 * snapshot.
 *
 * @param {Array<Object>} cards - Full array of cards from the vocabulary set
 * @param {Object} options - Options including signal, apiKey, groqApiKey, onProgress callback
 * @returns {Promise<{
 *   patchedCards: Array<Object>,
 *   updatedCount: number,
 *   failures: Array<Object>,
 *   undoSnapshot: Array<Object>
 * }>}
 */
export async function runBatchFillExamples(cards = [], options = {}) {
  const { signal, apiKey, groqApiKey, onProgress, onChunk, retryDelaysMs, chunkDelayMs } = options;
  // Cho phép test ghi đè nhịp chờ; production dùng hằng số ở trên.
  const retryDelays = Array.isArray(retryDelaysMs) ? retryDelaysMs : RETRY_DELAYS_MS;
  const maxAttempts = retryDelays.length + 1;
  const interChunkDelay = typeof chunkDelayMs === 'number' ? chunkDelayMs : CHUNK_DELAY_MS;

  // 1. Snapshot original cards for instant undo
  const undoSnapshot = cards.map((c) => ({ ...c }));

  // 2. Identify missing cards
  const missingCards = cards.filter(
    (c) => !c.example || !String(c.example).trim()
  );

  if (missingCards.length === 0) {
    return {
      patchedCards: cards,
      updatedCount: 0,
      failures: [],
      undoSnapshot,
    };
  }

  // 3. Group cards into API requests of APPLY_CHUNK_SIZE (10) so results
  //    stream back in small batches for realtime apply.
  const chunkSize = typeof options?.chunkSize === 'number' && options.chunkSize > 0
    ? options.chunkSize
    : APPLY_CHUNK_SIZE;
  const chunks = [];
  for (let i = 0; i < missingCards.length; i += chunkSize) {
    chunks.push(missingCards.slice(i, i + chunkSize));
  }

  const resultsMap = new Map(); // cardId -> { example, example_vi, ipa }
  const allFailures = [];
  let processedCount = 0;

  const countUpdatedCards = () =>
    cards.reduce((count, c) => count + (c && c.id && resultsMap.has(String(c.id)) ? 1 : 0), 0);

  // Dựng mảng thẻ đã vá từ kết quả tích luỹ — dùng cho cả áp dụng
  // realtime theo từng chunk (onChunk) lẫn kết quả cuối cùng.
  const buildPatchedCards = () => {
    const failuresMap = new Map(allFailures.map((f) => [String(f.id), f]));
    return cards.map((c) => {
      const resItem = resultsMap.get(String(c.id));
      if (resItem) {
        const updated = {
          ...c,
          example: resItem.example || c.example || '',
          example_vi: resItem.example_vi || c.example_vi || '',
        };

        // Also populate IPA if card lacked IPA and deterministic IPA was returned
        if ((!c.ipa || !String(c.ipa).trim()) && resItem.ipa) {
          updated.ipa = resItem.ipa;
        }

        return updated;
      }

      // F2: Even if example generation failed, apply CMUdict IPA if card lacked one
      const failItem = failuresMap.get(String(c.id));
      if (failItem && failItem.ipa && (!c.ipa || !String(c.ipa).trim())) {
        return {
          ...c,
          ipa: failItem.ipa,
        };
      }

      return c;
    });
  };

  for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
    if (signal?.aborted) {
      throw new DOMException('Thao tác đã bị hủy bởi người dùng.', 'AbortError');
    }

    // Nghỉ nhịp giữa các chunk để dàn đều tải token lên AI
    if (chunkIdx > 0 && interChunkDelay > 0) {
      await sleepWithAbort(interChunkDelay, signal);
    }

    const currentChunk = chunks[chunkIdx];
    const items = currentChunk.map((c) => {
      const parsed = parseCardTerm(c.term);
      return {
        id: String(c.id),
        term: parsed.cleanWord || c.term,
        definition: c.definition || '',
        pos: parsed.pos?.tag || (c.pos ? String(c.pos) : undefined),
        needs_ipa: !c.ipa || !String(c.ipa).trim(),
      };
    });

    let attempt = 0;
    let res = null;

    while (attempt < maxAttempts) {
      res = null;
      let chunkResults = 0;
      let chunkFailures = [];

      try {
        if (signal?.aborted) throw new DOMException('Thao tác đã bị hủy.', 'AbortError');
        res = await batchFillExamplesApi(items, { signal, apiKey, groqApiKey });
        chunkResults = res?.results?.length || 0;
        chunkFailures = res?.failures || [];
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        if (isRetryableStatus(err.status) && attempt < maxAttempts - 1) {
          // Ưu tiên Retry-After server gửi (kẹp 0.25s-45s), không có thì theo lịch backoff
          const hinted = Number(err.retryAfterMs);
          const delay =
            Number.isFinite(hinted) && hinted > 0
              ? Math.min(Math.max(hinted, 250), 45000)
              : retryDelays[attempt];
          await sleepWithAbort(delay, signal);
          attempt++;
          continue;
        }
        // Non-recoverable or attempts exhausted -> record all items as failures
        items.forEach((it) => {
          allFailures.push({
            id: it.id,
            reason: err.message || 'network_error',
          });
        });
        break;
      }

      // Backend cũ nuốt lỗi upstream và trả 200 với 0 kết quả + toàn bộ failures là
      // ai_generation_failed: đó là lỗi tạm thời phía AI, retry như 429 thay vì
      // ghi nhận fail hẳn cho cả chunk.
      const allAiFailed =
        chunkResults === 0 &&
        chunkFailures.length > 0 &&
        chunkFailures.every((f) => f.reason === 'ai_generation_failed');
      if (allAiFailed && attempt < maxAttempts - 1) {
        await sleepWithAbort(retryDelays[attempt], signal);
        attempt++;
        continue;
      }

      if (res && res.results) {
        res.results.forEach((r) => {
          if (r && r.id != null) {
            resultsMap.set(String(r.id), r);
          }
        });
      }
      if (res && res.failures) {
        allFailures.push(...res.failures);
      }
      break;
    }

    processedCount += currentChunk.length;
    if (typeof onProgress === 'function') {
      onProgress(processedCount, missingCards.length, chunkIdx + 1, chunks.length);
    }
    if (typeof onChunk === 'function') {
      onChunk({
        patchedCards: buildPatchedCards(),
        resultsMap: new Map(resultsMap),
        updatedCount: countUpdatedCards(),
        processedCount,
        totalCount: missingCards.length,
      });
    }
  }

  // 3.5. Lượt cứu tự động (partial-failure recovery): nếu có từ bị sót do AI
  //      bỏ quên hoặc validation loại, gom lại và thử lại 1 lần theo chunk nhỏ (5 từ).
  //      Chỉ cứu các lỗi cục bộ của AI/validation (không spam thêm request nếu vừa cạn retry 429/mạng).
  const RECOVERABLE_REASONS = new Set([
    'ai_generation_failed',
    'term_not_in_example',
    'invalid_sentence_length',
    'tautological_translation',
  ]);
  const retryableFailedIds = new Set(
    allFailures
      .filter((f) => f && f.id != null && RECOVERABLE_REASONS.has(f.reason) && !resultsMap.has(String(f.id)))
      .map((f) => String(f.id))
  );
  const recoveryCards = missingCards.filter((c) => retryableFailedIds.has(String(c.id)));

  if (recoveryCards.length > 0 && !signal?.aborted) {
    const recoveryChunks = [];
    for (let i = 0; i < recoveryCards.length; i += RECOVERY_CHUNK_SIZE) {
      recoveryChunks.push(recoveryCards.slice(i, i + RECOVERY_CHUNK_SIZE));
    }

    for (let rIdx = 0; rIdx < recoveryChunks.length; rIdx++) {
      if (signal?.aborted) {
        throw new DOMException('Thao tác đã bị hủy bởi người dùng.', 'AbortError');
      }
      if (interChunkDelay > 0) {
        await sleepWithAbort(interChunkDelay, signal);
      }
      const rChunk = recoveryChunks[rIdx];
      const rItems = rChunk.map((c) => {
        const parsed = parseCardTerm(c.term);
        return {
          id: String(c.id),
          term: parsed.cleanWord || c.term,
          definition: c.definition || '',
          pos: parsed.pos?.tag || (c.pos ? String(c.pos) : undefined),
          needs_ipa: !c.ipa || !String(c.ipa).trim(),
        };
      });

      try {
        const rRes = await batchFillExamplesApi(rItems, { signal, apiKey, groqApiKey });
        if (rRes && Array.isArray(rRes.results) && rRes.results.length > 0) {
          const recoveredIds = new Set();
          rRes.results.forEach((r) => {
            if (r && r.id != null) {
              const sid = String(r.id);
              resultsMap.set(sid, r);
              recoveredIds.add(sid);
            }
          });
          // Gỡ các từ đã cứu thành công khỏi danh sách failures
          for (let i = allFailures.length - 1; i >= 0; i--) {
            if (recoveredIds.has(String(allFailures[i]?.id))) {
              allFailures.splice(i, 1);
            }
          }
          if (typeof onChunk === 'function') {
            onChunk({
              patchedCards: buildPatchedCards(),
              resultsMap: new Map(resultsMap),
              updatedCount: countUpdatedCards(),
              processedCount,
              totalCount: missingCards.length,
            });
          }
        }
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        // Lượt cứu lỗi mạng/rate-limit -> giữ nguyên kết quả & failures đã có
      }
    }
  }

  // 4. Kết quả cuối: cùng helper đã dùng cho onChunk.
  return {
    patchedCards: buildPatchedCards(),
    updatedCount: countUpdatedCards(),
    failures: allFailures,
    undoSnapshot,
  };
}

// ---------- Job chay nen: tao vi du realtime ----------
// Job song o tang module nen dong modal van chay tiep; moi chunk xong la
// goi applyPatch de giao dien cap nhat danh sach ngay (realtime), khong
// con buoc "ap dung" don o cuoi.
let activeBatchFillJob = null;
const batchFillJobListeners = new Set();

function emitBatchFillJob() {
  batchFillJobListeners.forEach((fn) => {
    try {
      fn(activeBatchFillJob);
    } catch (_) {
      /* listener loi khong duoc lam sap job */
    }
  });
}

export function subscribeBatchFillJob(fn) {
  batchFillJobListeners.add(fn);
  fn(activeBatchFillJob);
  return () => batchFillJobListeners.delete(fn);
}

export function getBatchFillJob() {
  return activeBatchFillJob;
}

export function startBatchFillJob({ set, applyPatch, apiKey, groqApiKey }) {
  if (!set || !Array.isArray(set.cards)) return null;
  if (activeBatchFillJob && activeBatchFillJob.status === 'running') {
    return activeBatchFillJob;
  }
  const total = set.cards.filter(
    (c) => !c.example || !String(c.example).trim()
  ).length;
  const controller = new AbortController();
  const job = {
    setId: set.id,
    setTitle: set.title,
    status: 'running', // 'running' | 'done' | 'error' | 'cancelled'
    completed: 0,
    total,
    updatedCount: 0,
    failures: [],
    error: '',
    controller,
  };
  activeBatchFillJob = job;
  emitBatchFillJob();
  (async () => {
    try {
      const res = await runBatchFillExamples(set.cards, {
        signal: controller.signal,
        apiKey,
        groqApiKey,
        onProgress: (completed, tot) => {
          job.completed = completed;
          job.total = tot;
          emitBatchFillJob();
        },
        onChunk: ({ patchedCards, resultsMap, updatedCount }) => {
          job.updatedCount = updatedCount;
          if (typeof applyPatch === 'function') applyPatch(patchedCards, resultsMap);
          emitBatchFillJob();
        },
      });
      job.updatedCount = res.updatedCount;
      job.failures = res.failures || [];
      if (res.updatedCount === 0 && job.failures.length > 0) {
        job.status = 'error';
        job.error = `AI đang quá tải nên chưa tạo được ví dụ nào cho ${job.failures.length} từ. Đợi khoảng 30 giây rồi thử lại nhé — các từ đã có ví dụ không bị ảnh hưởng.`;
      } else {
        job.status = 'done';
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        job.status = 'cancelled';
      } else {
        job.status = 'error';
        job.error = (err && err.message) || 'Lỗi không xác định khi tạo ví dụ.';
      }
    }
    emitBatchFillJob();
    if (job.status === 'done' || job.status === 'cancelled') {
      setTimeout(() => {
        if (activeBatchFillJob === job) {
          activeBatchFillJob = null;
          emitBatchFillJob();
        }
      }, 8000);
    }
  })();
  return job;
}

export function cancelBatchFillJob() {
  if (
    activeBatchFillJob &&
    activeBatchFillJob.status === 'running' &&
    activeBatchFillJob.controller
  ) {
    activeBatchFillJob.controller.abort();
  }
}

export function dismissBatchFillJob() {
  if (activeBatchFillJob && activeBatchFillJob.status !== 'running') {
    activeBatchFillJob = null;
    emitBatchFillJob();
  }
}
