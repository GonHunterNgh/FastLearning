/**
 * Bridge giao tiếp giữa QuizFast Web và QuizFast Chrome Extension (v1.7.0+).
 * Dùng window.postMessage trong cùng origin để phát hiện extension và trích xuất
 * bộ thẻ Quizlet ngay trên trình duyệt thật của người dùng.
 */

const WEB_SOURCE = 'QUIZFAST_WEB';
const EXT_SOURCE = 'QUIZFAST_EXT';

let reqCounter = 0;
function nextRequestId() {
  reqCounter += 1;
  return `qf-bridge-${Date.now()}-${reqCounter}`;
}

export function detectQuizFastExtension(timeoutMs = 300) {
  if (typeof window === 'undefined') {
    return Promise.resolve({ available: false, version: null });
  }

  const datasetVersion =
    typeof document !== 'undefined' &&
    document.documentElement &&
    document.documentElement.dataset &&
    document.documentElement.dataset.quizfastExtensionVersion;
  if (datasetVersion) {
    return Promise.resolve({ available: true, version: String(datasetVersion) });
  }

  if (typeof window.addEventListener !== 'function' || typeof window.postMessage !== 'function') {
    return Promise.resolve({ available: false, version: null });
  }

  return new Promise((resolve) => {
    const requestId = nextRequestId();
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
    };

    const onMessage = (event) => {
      if (settled) return;
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== EXT_SOURCE || data.type !== 'PONG_EXTENSION' || data.requestId !== requestId) {
        return;
      }
      settled = true;
      cleanup();
      resolve({ available: true, version: data.version ? String(data.version) : null });
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ available: false, version: null });
    }, timeoutMs);

    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: WEB_SOURCE, type: 'PING_EXTENSION', requestId },
      window.location?.origin || '*'
    );
  });
}

export function scrapeQuizletViaExtension(url, timeoutMs = 55000) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || typeof window.postMessage !== 'function') {
    return Promise.reject(new Error('Trình duyệt không hỗ trợ cầu nối Extension.'));
  }

  return new Promise((resolve, reject) => {
    const requestId = nextRequestId();
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
    };

    const onMessage = (event) => {
      if (settled) return;
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== EXT_SOURCE || data.type !== 'SCRAPE_QUIZLET_RESULT' || data.requestId !== requestId) {
        return;
      }
      settled = true;
      cleanup();
      if (data.ok && Array.isArray(data.cards) && data.cards.length > 0) {
        resolve({ title: String(data.title || '').trim(), cards: data.cards });
      } else {
        reject(new Error(data.error || 'Extension không trích xuất được thẻ từ trên trang Quizlet.'));
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Quá thời gian chờ Extension trích xuất học phần Quizlet.'));
    }, timeoutMs);

    window.addEventListener('message', onMessage);
    window.postMessage(
      { source: WEB_SOURCE, type: 'SCRAPE_QUIZLET_VIA_EXTENSION', requestId, url: String(url || '') },
      window.location?.origin || '*'
    );
  });
}
