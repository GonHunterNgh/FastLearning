/**
 * Pure helpers for background Quizlet single and batch imports.
 */

export function sleepWithAbort(ms, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = (completed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timerId);
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      resolve(completed);
    };
    const onAbort = () => done(false);
    const timerId = setTimeout(() => done(true), ms);
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export function mapQuizletTermsToCards(terms, idPrefix, parseCardTerm, { useInlineIpa = false } = {}) {
  return (Array.isArray(terms) ? terms : []).map((t, idx) => {
    const parsed = parseCardTerm(t.term);
    const headword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || t.term);
    const example = t.example || parsed.exampleText || '';
    const ipa = t.ipa || (useInlineIpa ? parsed.inlineIpa : '') || '';
    return {
      id: `${idPrefix}-${idx}`,
      term: headword,
      definition: t.definition,
      ipa,
      example,
      example_vi: t.example_vi || '',
      isStarred: false,
    };
  });
}

export function extractQuizletId(url) {
  const m = url?.match(/quizlet\.com\/(?:[a-zA-Z]{2}\/)?(\d+)/);
  return m ? m[1] : null;
}

export function findExistingQuizletSet(sets, qid, quizletUrl) {
  return (Array.isArray(sets) ? sets : []).find((s) => {
    if (qid && (s.quizletId === qid || s.id === `set-quizlet-${qid}`)) return true;
    if (qid && s.description && s.description.includes(qid)) return true;
    if (s.quizletUrl && quizletUrl && s.quizletUrl === quizletUrl) return true;
    return false;
  });
}

export function buildBatchSetDescription(item) {
  if (item?.date) return `Ngày: ${item.date} • ${item.tabName || ''} • Quizlet: ${item.quizletUrl}`;
  if (item?.tabName) return `${item.tabName} • Quizlet: ${item.quizletUrl}`;
  return `Nhập từ Quizlet: ${item?.quizletUrl || ''}`;
}

export function sendQuizletNotification(title, options) {
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    new Notification(title, options);
  }
}
