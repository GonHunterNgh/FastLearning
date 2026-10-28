import { batchFillExamplesApi } from './api.js';
import { parseCardTerm } from './termParser.js';

export const CHUNK_SIZE = 15;

/**
 * Executes batch generation of English examples + Vietnamese translations for cards
 * missing examples. Pins chunking at 15 items, handles 429 backoff, and provides
 * non-destructive patching + full undo snapshot.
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
  const { signal, apiKey, groqApiKey, onProgress } = options;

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

  // 3. Chunk cards into groups of CHUNK_SIZE (15)
  const chunks = [];
  for (let i = 0; i < missingCards.length; i += CHUNK_SIZE) {
    chunks.push(missingCards.slice(i, i + CHUNK_SIZE));
  }

  const resultsMap = new Map(); // cardId -> { example, example_vi, ipa }
  const allFailures = [];
  let processedCount = 0;

  for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
    if (signal?.aborted) {
      throw new DOMException('Thao tác đã bị hủy bởi người dùng.', 'AbortError');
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

    while (attempt < 3) {
      try {
        if (signal?.aborted) throw new DOMException('Thao tác đã bị hủy.', 'AbortError');
        res = await batchFillExamplesApi(items, { signal, apiKey, groqApiKey });
        break; // Success
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        if (err.status === 429 && attempt < 2) {
          // Exponential backoff: 2.5s -> 5s
          const delay = 2500 * (attempt + 1);
          await new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, delay);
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
          attempt++;
        } else {
          // Non-recoverable or attempts exhausted -> record all items as failures
          items.forEach((it) => {
            allFailures.push({
              id: it.id,
              reason: err.message || 'network_error',
            });
          });
          break;
        }
      }
    }

    if (res && res.results) {
      res.results.forEach((r) => {
        resultsMap.set(String(r.id), r);
      });
    }
    if (res && res.failures) {
      allFailures.push(...res.failures);
    }

    processedCount += currentChunk.length;
    if (typeof onProgress === 'function') {
      onProgress(processedCount, missingCards.length, chunkIdx + 1, chunks.length);
    }
  }

  // 4. Construct patched cards preserving unmodified cards
  const patchedCards = cards.map((c) => {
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
    const failItem = allFailures.find((f) => String(f.id) === String(c.id));
    if (failItem && failItem.ipa && (!c.ipa || !String(c.ipa).trim())) {
      return {
        ...c,
        ipa: failItem.ipa,
      };
    }

    return c;
  });

  return {
    patchedCards,
    updatedCount: resultsMap.size,
    failures: allFailures,
    undoSnapshot,
  };
}
