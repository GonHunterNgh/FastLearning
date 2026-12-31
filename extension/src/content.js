/**
 * QuizFast Extension — content script (v1.6.2)
 * Bôi đen từ/câu -> bấm phím Ctrl -> popup tra cứu hiện ngay tại vị trí bôi đen.
 * Popup vẽ trong Shadow DOM để không bị CSS của trang đè, và không đè CSS trang.
 *
 * Nâng cấp v1.6:
 * 1. Tự động đồng bộ tài khoản & cookies khi lướt web QuizFast (hỗ trợ auto-connect không mở tab).
 * 2. Đọc âm thanh đa tầng (dictionary MP3 -> QuizFast TTS -> Web Speech API giọng tự nhiên).
 *    Nghe được cả phát âm từ vựng, câu ví dụ và bản dịch câu dài.
 * 3. Đảm bảo luôn hiện danh sách bộ từ (tự bù bộ mặc định nếu trống, fallback an toàn khi lọc thư mục, tạo bộ mới tại chỗ).
 */
(() => {
  'use strict';

  const EXTENSION_VERSION = '1.8.0';
  const UI = globalThis.QuizFastUI || {
    DEFAULT_FOLDER_NAME: 'Sổ tay Extension',
    DEFAULT_SET_TITLE: 'Từ lưu nhanh',
    ICONS: {
      speaker: '<svg class="qf-ico-speaker" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg><svg class="qf-ico-wave" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line class="qf-wave-bar" x1="7" y1="9" x2="7" y2="15"/><line class="qf-wave-bar" x1="12" y1="5" x2="12" y2="19"/><line class="qf-wave-bar" x1="17" y1="9" x2="17" y2="15"/></svg>',
      folder: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
      chevronDown: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',
      close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    },
    resolveTheme: (p) => (p === 'dark' ? 'dark' : 'light'),
    formatDestinationParts: (t) => ({ folderName: t?.folderName || 'Sổ tay Extension', setTitle: t?.setTitle || 'Từ lưu nhanh' }),
    mountDestinationPicker: null,
  };
  let activeThemePref = 'light';
  let activePickerOpen = false;
  let activePickerClose = null;
  try {
    chrome.storage?.local?.get?.('qfTheme', (st) => {
      if (st && st.qfTheme) activeThemePref = st.qfTheme;
    });
  } catch (_) {}
  const isProdQuizFast = location.origin === 'https://quizfast.nntz.tech';
  const isTopFrame = (!window.top || window === window.top);
  const isQuizFastBridgeOrigin = (
    isProdQuizFast ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1'
  );
  const isQuizletHost = (() => {
    const h = String(location.hostname || '').toLowerCase();
    return h === 'quizlet.com' || h.endsWith('.quizlet.com');
  })();
  const isQuizletStudySetPath = (pathname = location.pathname) => (
    isQuizletHost && /^\/(?:[a-z]{2}\/)?\d+/i.test(String(pathname || ''))
  );

  // ---------- Quizlet Page Extractor (Flow A & Flow B) ----------
  function cleanQuizletTitle(raw) {
    return String(raw || '')
      .replace(/\s*[-|–]\s*Quizlet.*$/i, '')
      .replace(/\s*Flashcards\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractQuizletSetFromPage() {
    const docTitle = String(document.title || '');
    const docTitleLower = docTitle.toLowerCase();
    const bodyTextLower = String(document.body?.innerText || document.body?.textContent || '').slice(0, 1200).toLowerCase();
    const isChallenge = Boolean(
      docTitleLower.includes('just a moment') ||
      docTitleLower.includes('chờ một chút') ||
      docTitleLower.includes('access to this page has been denied') ||
      docTitleLower.includes('human verification') ||
      bodyTextLower.includes('access to this page has been denied') ||
      bodyTextLower.includes('press & hold') ||
      bodyTextLower.includes('verify you are human') ||
      (typeof document.querySelector === 'function' && (
        document.querySelector('#challenge-running') ||
        document.querySelector('.px-captcha') ||
        document.querySelector('#px-captcha')
      ))
    );

    const cards = [];
    let title = '';
    const pushCard = (rawTerm, rawDef) => {
      const term = String(rawTerm || '').trim();
      const definition = String(rawDef || '').trim();
      if (term && definition) cards.push({ term, definition });
    };

    // Strategy 1: <script id="__NEXT_DATA__">
    try {
      const nextScript = typeof document.getElementById === 'function'
        ? document.getElementById('__NEXT_DATA__')
        : null;
      if (nextScript && nextScript.textContent) {
        const nextData = JSON.parse(nextScript.textContent);
        const pageProps = nextData?.props?.pageProps || {};
        let reduxState = null;
        if (pageProps.dehydratedReduxStateKey) {
          reduxState = typeof pageProps.dehydratedReduxStateKey === 'string'
            ? JSON.parse(pageProps.dehydratedReduxStateKey)
            : pageProps.dehydratedReduxStateKey;
        }
        title = cleanQuizletTitle(
          pageProps?.set?.title ||
          reduxState?.setPage?.set?.title ||
          reduxState?.studyModesCommon?.studiableData?.set?.title ||
          ''
        );

        let totalDeclared = 0;
        const declaredCandidates = [
          reduxState?.setPage?.set?.numTerms,
          reduxState?.setPage?.pagingMeta?.total,
          pageProps?.set?.numTerms,
          pageProps?.studyable?.numTerms,
          pageProps?.numTerms,
        ];
        for (const c of declaredCandidates) {
          const parsedNum = Number(c);
          if (Number.isFinite(parsedNum) && parsedNum > totalDeclared) {
            totalDeclared = Math.floor(parsedNum);
          }
        }

        const collectCards = (items, readPair) => {
          const list = [];
          const localSeen = new Set();
          let rawCount = 0;
          for (const item of items) {
            const [rawT, rawD] = readPair(item);
            const t = String(rawT || '').trim();
            const d = String(rawD || '').trim();
            if (!t || !d) continue;
            rawCount += 1;
            const k = `${t}\u0000${d}`;
            if (localSeen.has(k)) continue;
            localSeen.add(k);
            list.push({ term: t, definition: d });
          }
          return { list, rawCount };
        };

        // Assumption: all candidate sources below belong to the same Quizlet set,
        // so the longest list is the most complete representation (vs truncated preview).
        let best = { list: [], rawCount: 0 };
        const studiableItems = reduxState?.studyModesCommon?.studiableData?.studiableItems;
        if (Array.isArray(studiableItems) && studiableItems.length > 0) {
          const readSideText = (side) => {
            const media = Array.isArray(side?.media) ? side.media : [];
            const textMedia = media.find((m) => m && m.type === 1 && m.plainText) || media.find((m) => m && m.plainText);
            return textMedia ? textMedia.plainText : '';
          };
          const reduxRes = collectCards(studiableItems, (item) => {
            const sides = Array.isArray(item?.cardSides) ? item.cardSides : [];
            const wordSide = sides.find((s) => s?.label === 'word') || sides[0];
            const defSide = sides.find((s) => s?.label === 'definition') || sides[1];
            return [readSideText(wordSide), readSideText(defSide)];
          });
          if (reduxRes.list.length > best.list.length) best = reduxRes;
        }

        if (Array.isArray(pageProps.terms) && pageProps.terms.length > best.list.length) {
          const directRes = collectCards(pageProps.terms, (t) => [t?.word ?? t?.term, t?.definition]);
          if (directRes.list.length > best.list.length) best = directRes;
        }

        if (Array.isArray(pageProps?.set?.terms) && pageProps.set.terms.length > best.list.length) {
          const setRes = collectCards(pageProps.set.terms, (t) => [t?.word ?? t?.term, t?.definition]);
          if (setRes.list.length > best.list.length) best = setRes;
        }

        for (const c of best.list) {
          pushCard(c.term, c.definition);
        }
        cards._rawCount = best.rawCount;
        if (totalDeclared > 0) {
          cards._totalDeclared = totalDeclared;
        }
      }
    } catch (_) {}

    const declaredTotal = Number(cards._totalDeclared) || 0;
    const jsonRawCount = Math.max(cards.length, Number(cards._rawCount) || 0);

    // Strategy 2: DOM fallback (also runs if __NEXT_DATA__ returned a truncated preview)
    if ((cards.length === 0 || (declaredTotal > 0 && jsonRawCount < declaredTotal)) && typeof document.querySelectorAll === 'function') {
      try {
        const containerSelectors = [
          '.SetPageTerms-term',
          '[data-testid="set-page-term-card"]',
          '.SetPageTerm-content',
        ];
        let termNodes = [];
        for (const sel of containerSelectors) {
          const found = document.querySelectorAll(sel);
          if (found && found.length > 0) {
            termNodes = Array.from(found);
            break;
          }
        }
        for (const node of termNodes) {
          if (!node || typeof node.querySelector !== 'function') continue;
          const wordEl = node.querySelector('.SetPageTerm-wordText');
          const defEl = node.querySelector('.SetPageTerm-definitionText');
          if (wordEl && defEl) {
            pushCard(wordEl.textContent, defEl.textContent);
            continue;
          }
          if (typeof node.querySelectorAll === 'function') {
            const texts = node.querySelectorAll('.TermText');
            if (texts && texts.length >= 2) {
              pushCard(texts[0].textContent, texts[1].textContent);
            }
          }
        }
      } catch (_) {}
    }

    // Strategy 3: <script type="application/ld+json">
    if (cards.length === 0 && typeof document.querySelectorAll === 'function') {
      try {
        const ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
        for (const scriptEl of Array.from(ldScripts || [])) {
          if (!scriptEl?.textContent) continue;
          let ld;
          try { ld = JSON.parse(scriptEl.textContent); } catch (_) { continue; }
          const roots = Array.isArray(ld)
            ? ld
            : (Array.isArray(ld?.['@graph']) ? [ld, ...ld['@graph']] : [ld]);
          for (const root of roots) {
            if (!title && root?.name) title = cleanQuizletTitle(root.name);
            const parts = Array.isArray(root?.hasPart) ? root.hasPart : [];
            for (const part of parts) {
              const term = part?.text || part?.name || '';
              const def = part?.acceptedAnswer?.text || part?.suggestedAnswer?.text || part?.description || '';
              pushCard(term, def);
            }
          }
          if (cards.length > 0) break;
        }
      } catch (_) {}
    }

    if (!title && typeof document.querySelector === 'function') {
      try {
        const h1 = document.querySelector('h1');
        if (h1 && h1.textContent) title = cleanQuizletTitle(h1.textContent);
      } catch (_) {}
    }
    if (!title) {
      title = cleanQuizletTitle(docTitle) || 'Học phần Quizlet';
    }

    const rawExtractedCount = Math.max(cards.length, Number(cards._rawCount) || 0);
    delete cards._rawCount;
    delete cards._totalDeclared;
    const isIncomplete = Boolean(declaredTotal > 0 && cards.length > 0 && rawExtractedCount < declaredTotal);

    return {
      ok: cards.length > 0 && !isIncomplete,
      title,
      cards,
      totalDeclared: declaredTotal || null,
      isIncomplete,
      error: isIncomplete
        ? `Trang Quizlet chỉ mới hiển thị ${cards.length}/${declaredTotal} thẻ (bản xem trước). Hãy cuộn hết trang hoặc dùng 'Xuất/Export' để nhập đủ.`
        : null,
      isChallenge,
      url: location.href,
    };
  }

  // ---------- Flow B: Web-to-Extension bridge on QuizFast pages ----------
  if (isTopFrame && isQuizFastBridgeOrigin) {
    try {
      if (document.documentElement) {
        if (!document.documentElement.dataset) document.documentElement.dataset = {};
        document.documentElement.dataset.quizfastExtensionVersion = EXTENSION_VERSION;
      }
    } catch (_) {}

    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'QUIZFAST_WEB') return;
      const targetOrigin = (window.location && window.location.origin) || location.origin || '*';

      if (data.type === 'PING_EXTENSION') {
        if (typeof window.postMessage === 'function') {
          window.postMessage(
            {
              source: 'QUIZFAST_EXT',
              type: 'PONG_EXTENSION',
              requestId: data.requestId,
              version: EXTENSION_VERSION,
            },
            targetOrigin
          );
        }
        return;
      }

      if (data.type === 'SCRAPE_QUIZLET_VIA_EXTENSION') {
        send({ type: 'SCRAPE_QUIZLET_URL_IN_TAB', url: data.url }, (res) => {
          if (typeof window.postMessage === 'function') {
            window.postMessage(
              {
                source: 'QUIZFAST_EXT',
                type: 'SCRAPE_QUIZLET_RESULT',
                requestId: data.requestId,
                ...(res || { ok: false, error: 'Không nhận được phản hồi từ extension.' }),
              },
              targetOrigin
            );
          }
        });
      }
    });
  }

  // Xóa sạch cookie mirror cũ nếu có và gửi sync tài khoản từ top-level page của QuizFast production
  if (isProdQuizFast && isTopFrame) {
    try {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      // Xóa cookie mirror cũ (bảo mật: không mirror web token vào cookie nữa)
      document.cookie = `quizfast_token_v1=; path=/; max-age=0; SameSite=Lax${secure}`;
      const token = localStorage.getItem('quizfast_token_v1');
      const userStr = localStorage.getItem('quizfast_user_v1');
      chrome.runtime.sendMessage({
        type: 'SYNC_QUIZFAST_ACCOUNT',
        token: token || null,
        user: token && userStr ? JSON.parse(userStr) : null,
        origin: location.origin,
      });
    } catch (_) {}
  }

  // Lắng nghe yêu cầu đọc auth / extract Quizlet từ background
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'GET_QUIZFAST_AUTH') {
      if (!chrome.runtime?.id || sender?.id !== chrome.runtime.id) {
        sendResponse(null);
        return false;
      }
      if (!isProdQuizFast || !isTopFrame) {
        sendResponse(null);
        return false;
      }
      try {
        const token = localStorage.getItem('quizfast_token_v1');
        const userStr = localStorage.getItem('quizfast_user_v1');
        sendResponse({
          token,
          user: userStr ? JSON.parse(userStr) : null,
          origin: location.origin,
        });
      } catch (_) {
        sendResponse(null);
      }
      return true;
    }

    if (msg && msg.type === 'EXTRACT_QUIZLET_SET') {
      if (!chrome.runtime?.id || sender?.id !== chrome.runtime.id) {
        sendResponse(null);
        return false;
      }
      if (!isTopFrame) {
        return false;
      }
      try {
        sendResponse(extractQuizletSetFromPage());
      } catch (err) {
        sendResponse({
          ok: false,
          title: '',
          cards: [],
          isChallenge: false,
          url: location.href,
          error: String((err && err.message) || err),
        });
      }
      return true;
    }
  });

  const HOST_ID = 'quizfast-ext-root';
  const MAX_PHRASE_LEN = 500;

  let lastSelection = null; // { text, rect, context }
  let hostEl = null;
  let shadow = null;
  let activeAudio = null;
  let activeAudioCtx = null;
  let activeAudioSource = null;
  let activeUtterance = null;
  let activeTier1Timer = null;
  let audioPlaybackSeq = 0;
  let lookupSeq = 0; // Chống race condition khi bôi đen liên tiếp

  // Cache danh sách thư mục & bộ từ
  let cachedSetsData = null;
  let anchor = null;
  let layoutPending = false;

  function send(msg, callback) {
    try {
      chrome.runtime.sendMessage(msg, response => {
        const error = chrome.runtime.lastError;
        callback(error ? { ok: false, error: 'Extension vừa được cập nhật. Tải lại trang để tiếp tục.' } : response);
      });
    } catch (_) {
      callback({ ok: false, error: 'Extension vừa được cập nhật. Tải lại trang để tiếp tục.' });
    }
  }

  const request = msg => new Promise(resolve => send(msg, resolve));

  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.qfTheme) {
      activeThemePref = changes.qfTheme.newValue || 'light';
      const card = shadow?.querySelector?.('.qf-card');
      if (card && typeof card.setAttribute === 'function') {
        card.setAttribute('data-theme', UI.resolveTheme(activeThemePref));
      }
    }
    if (area === 'local' && (changes.qfToken || changes.qfAccountIdentity || changes.qfTargetSetId)) {
      cachedSetsData = null;
      if (changes.qfAccountIdentity?.oldValue && changes.qfAccountIdentity.oldValue !== changes.qfAccountIdentity.newValue) closePopup();
    }
  });

  // ---------- Bắt selection ----------
  function readSelection() {
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && ['text', 'search', 'url', 'email', ''].includes(ae.type || 'text')))) {
      const start = ae.selectionStart;
      const end = ae.selectionEnd;
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        const text = (ae.value || '').slice(start, end).trim();
        if (text) {
          const r = ae.getBoundingClientRect();
          return { text, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }, context: (ae.value || '').slice(0, 300) };
        }
      }
      return null;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const text = sel.toString().trim();
    if (!text) return null;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    let context = text;
    try {
      let containerNode = range.startContainer;
      let nodeText = containerNode && containerNode.textContent ? containerNode.textContent : '';
      let approxIdx = (containerNode && containerNode.nodeType === 3 && typeof range.startOffset === 'number')
        ? range.startOffset
        : -1;
      if (!nodeText || nodeText.trim().length < 30) {
        let parent = containerNode && containerNode.parentElement;
        while (parent && !/^(P|DIV|LI|ARTICLE|SECTION|BLOCKQUOTE|H[1-6])$/i.test(parent.tagName) && parent !== document.body) {
          parent = parent.parentElement;
        }
        if (parent && parent.textContent) {
          nodeText = parent.textContent;
          // Estimate exact selection offset inside parent to avoid matching an earlier occurrence
          approxIdx = -1;
          if (typeof document.createRange === 'function') {
            try {
              const preRange = document.createRange();
              preRange.selectNodeContents(parent);
              preRange.setEnd(range.startContainer, range.startOffset || 0);
              approxIdx = preRange.toString().length;
            } catch (_) { approxIdx = -1; }
          }
        }
      }
      if (nodeText && nodeText.includes(text)) {
        // 1. Prefer exact selection offset (handles inline markup like <span>run</span><sup>1</sup> -> "run1")
        let idx = -1;
        if (approxIdx >= 0 && nodeText.slice(approxIdx, approxIdx + text.length) === text) {
          idx = approxIdx;
        } else {
          // 2. Fallback: find word-boundary occurrence closest to approxIdx (avoids matching "run" inside "drunk")
          const isWordChar = (ch) => Boolean(ch && /[A-Za-z0-9_]/.test(ch));
          let pos = 0;
          let bestDist = Infinity;
          while ((pos = nodeText.indexOf(text, pos)) !== -1) {
            const leftOk = !isWordChar(nodeText[pos - 1]);
            const rightOk = !isWordChar(nodeText[pos + text.length]);
            if (leftOk && rightOk) {
              if (approxIdx < 0) { idx = pos; break; }
              const dist = Math.abs(pos - approxIdx);
              if (dist < bestDist) { bestDist = dist; idx = pos; }
            }
            pos += 1;
          }
          if (idx === -1) idx = nodeText.indexOf(text);
        }
        const isSentenceEnd = (pos) => {
          const ch = nodeText[pos];
          if (ch === '\n' || ch === '!' || ch === '?') return true;
          if (ch !== '.') return false;
          // Do not split on decimals (3.14) or non-sentence-ending abbreviations (Mr., Dr., U.S., e.g.)
          if (pos > 0 && pos + 1 < nodeText.length && /\d/.test(nodeText[pos - 1]) && /\d/.test(nodeText[pos + 1])) return false;
          const before = nodeText.slice(Math.max(0, pos - 6), pos + 1);
          if (/(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e|U\.S|U\.K)\.$/i.test(before)) return false;
          return true;
        };
        let s = idx;
        while (s > 0 && !isSentenceEnd(s - 1)) s--;
        let e = idx + text.length;
        while (e < nodeText.length && !isSentenceEnd(e)) e++;
        const rawEnd = Math.min(e + 1, nodeText.length);
        const rawSentence = nodeText.slice(s, rawEnd);
        const leadingTrim = rawSentence.length - rawSentence.trimStart().length;
        let sentence = rawSentence.trim();
        if (sentence.length > 300) {
          // Keep a 300-char window that always includes the highlighted term (using post-trim coordinates)
          const relIdx = Math.max(0, idx - s - leadingTrim);
          const winStart = Math.max(0, Math.min(relIdx - 100, sentence.length - 300));
          sentence = sentence.slice(winStart, winStart + 300).trim();
        }
        context = sentence || text;
      }
    } catch (_) {}

    return { text, rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }, context };
  }

  function refreshSelection() {
    const s = readSelection();
    if (s) lastSelection = s;
  }

  document.addEventListener('mouseup', () => setTimeout(refreshSelection, 10), true);
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey || e.key === 'Shift') setTimeout(refreshSelection, 10);
  }, true);

  // ---------- Kích hoạt bằng phím Ctrl / Cmd ----------
  let ctrlDown = false;
  let hasOtherKey = false;

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if (!ctrlDown) {
        ctrlDown = true;
        hasOtherKey = false;
      }
    } else if (ctrlDown) {
      hasOtherKey = true;
    }
  }, true);

  document.addEventListener('mousedown', () => {
    if (ctrlDown) hasOtherKey = true;
  }, true);

  window.addEventListener('blur', () => {
    ctrlDown = false;
    hasOtherKey = false;
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if (ctrlDown && !hasOtherKey) {
        const s = readSelection() || lastSelection;
        if (s && s.text) {
          if (s.text.length > MAX_PHRASE_LEN) {
            openPopup(s, { tooLong: true });
          } else {
            openPopup(s, null);
          }
        }
      }
      ctrlDown = false;
      hasOtherKey = false;
    }
  }, true);

  // ---------- Popup (Shadow DOM — synced with QuizFast Light/Dark Theme) ----------
  const CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    .qf-card, .qf-card[data-theme="light"] {
      --qf-bg: #f6f7f9;
      --qf-surface: #ffffff;
      --qf-surface-hover: #fafbfc;
      --qf-surface-subtle: #eef0f4;
      --qf-accent: #c0392b;
      --qf-accent-hover: #96281b;
      --qf-accent-soft: rgba(192, 57, 43, 0.08);
      --qf-accent-soft-strong: rgba(192, 57, 43, 0.14);
      --qf-accent-border: rgba(192, 57, 43, 0.28);
      --qf-text: #1a2a3a;
      --qf-text-secondary: #5b6474;
      --qf-text-muted: #8a94a6;
      --qf-border: #e3e6ea;
      --qf-border-strong: #cbd0d7;
      --qf-ok: #1e8449;
      --qf-err: #c0392b;
      --qf-shadow-pop: 0 12px 34px rgba(26, 42, 58, 0.16), 0 2px 8px rgba(26, 42, 58, 0.08);
      --qf-radius-sm: 8px;
      --qf-radius-md: 12px;
      font-family: 'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--qf-surface);
      color: var(--qf-text);
      border-radius: 14px;
      box-shadow: var(--qf-shadow-pop);
      border: 1px solid var(--qf-border);
      width: 356px;
      max-width: calc(100vw - 24px);
      padding: 14px 16px;
      font-size: 13.5px;
      line-height: 1.5;
      max-height: calc(100vh - 24px);
      overflow: auto;
      overscroll-behavior: contain;
      overflow-wrap: anywhere;
      -webkit-font-smoothing: antialiased;
    }
    .qf-card[data-theme="dark"] {
      --qf-bg: #0a092d;
      --qf-surface: #131738;
      --qf-surface-hover: #1d234a;
      --qf-surface-subtle: #1b203c;
      --qf-accent: #4255ff;
      --qf-accent-hover: #3142e6;
      --qf-accent-soft: rgba(66, 85, 255, 0.16);
      --qf-accent-soft-strong: rgba(66, 85, 255, 0.28);
      --qf-accent-border: rgba(168, 188, 255, 0.35);
      --qf-text: #ffffff;
      --qf-text-secondary: #a6afcc;
      --qf-text-muted: #7b84a4;
      --qf-border: #2e3856;
      --qf-border-strong: #435078;
      --qf-ok: #23b26d;
      --qf-err: #ff6b7a;
      --qf-shadow-pop: 0 14px 40px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08);
    }
    [hidden] { display: none !important; }
    button, input { font-family: inherit; }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--qf-accent); outline-offset: 2px; }
    .qf-head { display: flex; align-items: flex-start; gap: 8px; }
    .qf-term { font-size: 20px; font-weight: 700; flex: 1; line-height: 1.25; letter-spacing: -0.01em; word-break: break-word; color: var(--qf-text); }
    .qf-audio-btn {
      display: inline-flex; align-items: center; justify-content: center;
      width: 34px; height: 34px; min-width: 34px; padding: 0; border-radius: 50%;
      border: 1px solid var(--qf-border); background: var(--qf-surface-subtle);
      color: var(--qf-text-secondary); cursor: pointer; flex-shrink: 0;
      transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, transform 120ms ease;
    }
    .qf-audio-btn:hover { background: var(--qf-accent-soft); border-color: var(--qf-accent-border); color: var(--qf-accent); }
    .qf-audio-btn:active { transform: scale(0.94); }
    .qf-audio-btn .qf-ico-wave { display: none; }
    .qf-audio-btn.playing, .qf-audio-btn.is-playing {
      background: var(--qf-accent-soft-strong); border-color: var(--qf-accent); color: var(--qf-accent);
    }
    .qf-audio-btn.playing .qf-ico-speaker, .qf-audio-btn.is-playing .qf-ico-speaker { display: none; }
    .qf-audio-btn.playing .qf-ico-wave, .qf-audio-btn.is-playing .qf-ico-wave { display: block; }
    .qf-audio-btn.playing .qf-wave-bar, .qf-audio-btn.is-playing .qf-wave-bar {
      transform-box: fill-box; transform-origin: center; animation: qf-wave-pulse 0.85s ease-in-out infinite;
    }
    .qf-audio-btn.playing .qf-wave-bar:nth-child(2), .qf-audio-btn.is-playing .qf-wave-bar:nth-child(2) { animation-delay: 0.15s; }
    .qf-audio-btn.playing .qf-wave-bar:nth-child(3), .qf-audio-btn.is-playing .qf-wave-bar:nth-child(3) { animation-delay: 0.3s; }
    @keyframes qf-wave-pulse { 0%, 100% { transform: scaleY(0.55); opacity: 0.7; } 50% { transform: scaleY(1.15); opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .qf-audio-btn .qf-wave-bar { animation: none !important; } }
    .qf-close {
      display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; border: 0; border-radius: 7px;
      background: transparent; color: var(--qf-text-muted); cursor: pointer; padding: 0; flex-shrink: 0;
    }
    .qf-close:hover { background: var(--qf-surface-subtle); color: var(--qf-text); }
    .qf-ipa { color: var(--qf-text-secondary); margin-top: 2px; font-size: 12.5px; }
    .qf-lemma { color: var(--qf-accent); font-size: 11.5px; margin-top: 2px; font-weight: 500; }
    .qf-posrow { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .qf-pos {
      background: var(--qf-accent-soft); color: var(--qf-accent);
      border: 1px solid var(--qf-accent-border); border-radius: 999px;
      padding: 1px 8px; font-size: 11.5px; font-weight: 600;
    }
    .qf-meaning { font-weight: 600; font-size: 14.5px; color: var(--qf-text); }
    .qf-orig { color: var(--qf-text-secondary); font-size: 12.5px; margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .qf-trans { margin-top: 8px; font-size: 14.5px; font-weight: 500; color: var(--qf-text); }
    .qf-save-zone { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
    .qf-dest-pill {
      display: flex; align-items: center; gap: 7px; width: 100%; min-height: 36px;
      padding: 6px 10px; border: 1px solid var(--qf-border-strong); border-radius: 8px;
      background: var(--qf-bg); color: var(--qf-text); font-size: 12.5px; font-weight: 500;
      cursor: pointer; text-align: left;
    }
    .qf-dest-pill:hover { border-color: var(--qf-accent-border); }
    .qf-dest-pill[aria-expanded="true"] { border-color: var(--qf-accent); box-shadow: 0 0 0 2px var(--qf-accent-soft); }
    .qf-dest-pill__ico { color: var(--qf-accent); display: inline-flex; flex-shrink: 0; }
    .qf-dest-pill__text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qf-dest-pill__folder { color: var(--qf-text-secondary); }
    .qf-dest-pill__sep { color: var(--qf-text-muted); margin: 0 4px; }
    .qf-dest-pill__set { color: var(--qf-text); font-weight: 600; }
    .qf-dest-pill__chev { color: var(--qf-text-muted); display: inline-flex; flex-shrink: 0; transition: transform 150ms ease; }
    .qf-dest-pill[aria-expanded="true"] .qf-dest-pill__chev { transform: rotate(180deg); }
    .qf-save-btn, .qf-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      width: 100%; min-height: 38px; padding: 0 14px; border: 0; border-radius: 8px;
      background: var(--qf-accent); color: #fff; font-weight: 600; font-size: 13.5px;
      cursor: pointer; transition: background-color 140ms ease, transform 120ms ease;
    }
    .qf-save-btn:hover:not(:disabled), .qf-btn:hover:not(:disabled) { background: var(--qf-accent-hover); }
    .qf-save-btn:active:not(:disabled), .qf-btn:active:not(:disabled) { transform: scale(0.97); }
    .qf-save-btn:disabled, .qf-btn:disabled { opacity: 0.55; cursor: default; }
    .qf-btn--sm { min-height: 32px; padding: 0 10px; font-size: 12px; width: auto; }
    .qf-btn--ghost { background: var(--qf-surface-subtle); color: var(--qf-text); }
    .qf-btn--ghost:hover:not(:disabled) { background: var(--qf-border); }
    .qf-link { background: none; border: 0; color: var(--qf-accent); cursor: pointer; padding: 4px 0; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px; }
    .qf-link:hover { text-decoration: underline; }
    .qf-link--muted { color: var(--qf-text-secondary); font-weight: 500; }
    .qf-actions { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 4px; }
    .qf-muted { font-size: 11.5px; color: var(--qf-text-secondary); margin-top: 6px; font-variant-numeric: tabular-nums; }
    .qf-status { font-size: 12px; margin-top: 4px; color: var(--qf-ok); font-weight: 500; }
    .qf-foot { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--qf-border); }
    .qf-disable { display: flex; align-items: center; gap: 6px; color: var(--qf-text-muted); font-size: 11.5px; cursor: pointer; }
    .qf-loading, .qf-error { color: var(--qf-text-secondary); padding: 4px 0; font-size: 13px; }
    .qf-error { color: var(--qf-err); }
    .qf-raw-input, .qf-input {
      width: 100%; min-height: 36px; padding: 7px 10px; border: 1px solid var(--qf-border-strong);
      border-radius: 8px; background: var(--qf-bg); color: var(--qf-text); font-size: 12.5px; margin-top: 8px;
    }
    .qf-raw-input:focus, .qf-input:focus { outline: none; border-color: var(--qf-accent); background: var(--qf-surface); }

    /* Embedded Folder-First Picker */
    .qf-picker { background: var(--qf-surface); border: 1px solid var(--qf-border); border-radius: 10px; overflow: hidden; }
    .qf-picker__search-wrap { position: relative; padding: 7px; border-bottom: 1px solid var(--qf-border); }
    .qf-picker__search-ico { position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: var(--qf-text-muted); pointer-events: none; display: inline-flex; }
    .qf-picker__search { width: 100%; min-height: 30px; padding: 4px 9px 4px 28px; border: 1px solid var(--qf-border); border-radius: 7px; background: var(--qf-bg); color: var(--qf-text); font-size: 12px; }
    .qf-picker__search:focus { outline: none; border-color: var(--qf-accent); background: var(--qf-surface); }
    .qf-picker__recent { display: flex; align-items: center; gap: 5px; padding: 5px 7px; border-bottom: 1px solid var(--qf-border); overflow-x: auto; scrollbar-width: none; }
    .qf-picker__recent::-webkit-scrollbar { display: none; }
    .qf-picker__recent-lbl { font-size: 10.5px; font-weight: 600; color: var(--qf-text-muted); white-space: nowrap; }
    .qf-picker__chip { padding: 2px 8px; border: 1px solid var(--qf-border); border-radius: 999px; background: var(--qf-bg); color: var(--qf-text); font-size: 11px; white-space: nowrap; cursor: pointer; flex-shrink: 0; }
    .qf-picker__chip:hover, .qf-picker__chip.is-selected { border-color: var(--qf-accent-border); background: var(--qf-accent-soft); color: var(--qf-accent); font-weight: 600; }
    .qf-picker__crumb { display: flex; align-items: center; gap: 5px; padding: 6px 8px; border-bottom: 1px solid var(--qf-border); background: var(--qf-surface-hover); }
    .qf-picker__back { display: inline-flex; align-items: center; gap: 3px; border: 0; background: transparent; color: var(--qf-text-secondary); font-size: 11.5px; font-weight: 600; padding: 2px 4px; border-radius: 5px; cursor: pointer; }
    .qf-picker__back:hover { color: var(--qf-accent); background: var(--qf-accent-soft); }
    .qf-picker__crumb-sep { color: var(--qf-text-muted); font-size: 11.5px; }
    .qf-picker__crumb-cur { font-size: 12px; font-weight: 700; color: var(--qf-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qf-picker__list { max-height: 190px; overflow-y: auto; overscroll-behavior: contain; padding: 4px; }
    .qf-picker__row { display: flex; align-items: center; gap: 7px; width: 100%; padding: 6px 8px; border: 0; border-radius: 7px; background: transparent; color: var(--qf-text); font-size: 12px; cursor: pointer; text-align: left; }
    .qf-picker__row:hover, .qf-picker__row.is-active { background: var(--qf-surface-hover); }
    .qf-picker__row.is-selected { background: var(--qf-accent-soft); }
    .qf-picker__row-ico { display: inline-flex; align-items: center; justify-content: center; width: 16px; color: var(--qf-text-secondary); flex-shrink: 0; }
    .qf-picker__row.is-selected .qf-picker__row-ico, .qf-picker__row.has-selected .qf-picker__row-ico { color: var(--qf-accent); }
    .qf-picker__row-main { flex: 1; min-width: 0; }
    .qf-picker__row-title { display: block; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qf-picker__row.is-selected .qf-picker__row-title { color: var(--qf-accent); font-weight: 600; }
    .qf-picker__row-sub { display: block; font-size: 10.5px; color: var(--qf-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qf-picker__count { font-size: 10.5px; font-weight: 500; color: var(--qf-text-secondary); background: var(--qf-surface-subtle); padding: 1px 6px; border-radius: 999px; white-space: nowrap; font-variant-numeric: tabular-nums; flex-shrink: 0; }
    .qf-picker__row.is-selected .qf-picker__count { background: var(--qf-accent-soft-strong); color: var(--qf-accent); }
    .qf-picker__chev { color: var(--qf-text-muted); display: inline-flex; flex-shrink: 0; }
    .qf-picker__empty { padding: 14px 8px; text-align: center; font-size: 11.5px; color: var(--qf-text-muted); }
    .qf-picker__footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 8px; border-top: 1px solid var(--qf-border); background: var(--qf-surface-hover); }
    .qf-picker__create-form { padding: 7px; border-top: 1px solid var(--qf-border); background: var(--qf-bg); display: flex; flex-direction: column; gap: 6px; }
    .qf-picker__create-form .qf-input { margin-top: 0; min-height: 32px; }
    .qf-picker__create-actions { display: flex; gap: 6px; }
    .qf-picker__create-actions .qf-btn { flex: 1; }
  `;

  function getAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
      activeAudioCtx = new Ctx();
    }
    return activeAudioCtx;
  }

  function decodeBase64DataUrl(dataUrl) {
    const commaIdx = String(dataUrl || '').indexOf(',');
    if (commaIdx < 0) return null;
    const b64 = dataUrl.slice(commaIdx + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  function stopAudio() {
    audioPlaybackSeq += 1;
    if (activeTier1Timer) {
      clearTimeout(activeTier1Timer);
      activeTier1Timer = null;
    }
    if (activeAudioSource) {
      try { activeAudioSource.onended = null; activeAudioSource.stop(); } catch (_) {}
      activeAudioSource = null;
    }
    if (activeAudio) {
      try {
        activeAudio.onplaying = null;
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch (_) {}
      activeAudio = null;
    }
    activeUtterance = null;
    try {
      if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
    if (shadow) {
      shadow.querySelectorAll('.qf-speak.playing').forEach((btn) => btn.classList.remove('playing'));
    }
  }

  function recordAudioDiag(tier) {
    try {
      if (!chrome.storage?.local) return;
      chrome.storage.local.get('qfAudioDiag', (st) => {
        const diag = (st && st.qfAudioDiag) || { tier1Fails: 0, tier2Fails: 0, tier3Fails: 0, lastFailAt: 0 };
        if (tier === 'tier1') diag.tier1Fails = Math.min((diag.tier1Fails || 0) + 1, 99999);
        if (tier === 'tier2') diag.tier2Fails = Math.min((diag.tier2Fails || 0) + 1, 99999);
        if (tier === 'tier3') diag.tier3Fails = Math.min((diag.tier3Fails || 0) + 1, 99999);
        diag.lastFailAt = Date.now();
        chrome.storage.local.set({ qfAudioDiag: diag });
      });
    } catch (_) {}
  }

  // Phát âm đa tầng: dictionary MP3 -> QuizFast TTS (Web Audio API vượt CSP media-src) -> Web Speech API
  function playAudio(text, primaryUrl, _legacyFallbackUrl, btnEl, lemmaId = null) {
    stopAudio();
    const playbackSeq = audioPlaybackSeq;
    if (btnEl) btnEl.classList.add('playing');

    // Khởi tạo / mở khóa AudioContext NGAY trong click gesture của người dùng
    let preUnlockedCtx = null;
    try {
      preUnlockedCtx = getAudioContext();
      if (preUnlockedCtx && preUnlockedCtx.state === 'suspended' && typeof preUnlockedCtx.resume === 'function') {
        preUnlockedCtx.resume().catch(() => {});
      }
    } catch (_) {
      preUnlockedCtx = null;
    }

    const done = () => {
      if (btnEl) btnEl.classList.remove('playing');
    };

    let fellBack = false;
    let spoke = false;

    function tryWebSpeech() {
      if (playbackSeq !== audioPlaybackSeq) return;
      if (spoke) return;
      spoke = true;
      try {
        if (!window.speechSynthesis) { done(); return; }
        const synth = window.speechSynthesis;
        const hadPending = Boolean(synth.speaking || synth.pending);
        if (hadPending) {
          synth.cancel();
        }
        const speakNow = () => {
          if (playbackSeq !== audioPlaybackSeq) return;
          try {
            if (typeof synth.resume === 'function') synth.resume();
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'en-US';
            u.rate = 0.92;
            const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
            const usVoice = voices.find((v) => v.lang && v.lang.startsWith('en') && (v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha') || v.name.includes('Alex')));
            if (usVoice) u.voice = usVoice;
            activeUtterance = u;
            u.onend = () => { if (activeUtterance === u) activeUtterance = null; done(); };
            u.onerror = () => { if (activeUtterance === u) activeUtterance = null; recordAudioDiag('tier3'); done(); };
            synth.speak(u);
          } catch (_) {
            recordAudioDiag('tier3');
            done();
          }
        };
        if (hadPending) {
          setTimeout(speakNow, 35);
        } else {
          speakNow();
        }
      } catch (_) {
        recordAudioDiag('tier3');
        done();
      }
    }

    async function playDataUrlViaWebAudio(dataUrl) {
      const ctx = preUnlockedCtx || getAudioContext();
      if (!ctx || typeof ctx.decodeAudioData !== 'function') return false;
      const arrayBuf = decodeBase64DataUrl(dataUrl);
      if (!arrayBuf || arrayBuf.byteLength === 0) return false;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        await ctx.resume();
      }
      const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
      if (playbackSeq !== audioPlaybackSeq) return true;
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      activeAudioSource = source;
      source.onended = () => {
        if (activeAudioSource === source) activeAudioSource = null;
        if (playbackSeq === audioPlaybackSeq) done();
      };
      source.start(0);
      return true;
    }

    async function playOfficialTts() {
      try {
        const result = await request({
          type: 'SYNTHESIZE_TTS',
          text,
          ...(lemmaId ? { lemmaId } : {}),
        });
        if (playbackSeq !== audioPlaybackSeq) return;
        if (!result?.ok || !result.audioDataUrl) throw new Error(result?.error || 'TTS unavailable');

        // Ưu tiên Web Audio API để tránh bị CSP media-src của trang web chặn data: URI
        try {
          const playedViaWebAudio = await playDataUrlViaWebAudio(result.audioDataUrl);
          if (playedViaWebAudio) return;
        } catch (_) {
          // Rơi xuống HTMLAudioElement bên dưới
        }

        if (playbackSeq !== audioPlaybackSeq) return;
        activeAudio = new Audio(result.audioDataUrl);
        activeAudio.onended = done;
        activeAudio.onerror = () => {
          if (playbackSeq === audioPlaybackSeq) { recordAudioDiag('tier2'); tryWebSpeech(); }
        };
        activeAudio.play().catch(() => {
          if (playbackSeq === audioPlaybackSeq) { recordAudioDiag('tier2'); tryWebSpeech(); }
        });
      } catch (_) {
        if (playbackSeq !== audioPlaybackSeq) return;
        recordAudioDiag('tier2');
        tryWebSpeech();
      }
    }

    let tier1Timer = null;
    const clearTier1Timer = () => {
      if (tier1Timer) {
        clearTimeout(tier1Timer);
        if (activeTier1Timer === tier1Timer) activeTier1Timer = null;
        tier1Timer = null;
      }
    };

    function playFallback() {
      if (playbackSeq !== audioPlaybackSeq) return;
      clearTier1Timer();
      if (fellBack) return;
      fellBack = true;
      playOfficialTts();
    }

    if (primaryUrl) {
      try {
        const audio = new Audio(primaryUrl);
        activeAudio = audio;
        const onPrimaryStarted = () => {
          if (playbackSeq !== audioPlaybackSeq) return;
          clearTier1Timer();
        };
        audio.onplaying = onPrimaryStarted;
        audio.onended = () => {
          if (playbackSeq !== audioPlaybackSeq) return;
          clearTier1Timer();
          done();
        };
        audio.onerror = () => {
          if (playbackSeq === audioPlaybackSeq) {
            recordAudioDiag('tier1');
            playFallback();
          }
        };
        tier1Timer = setTimeout(() => {
          if (playbackSeq === audioPlaybackSeq && !fellBack) {
            try { audio.pause(); } catch (_) {}
            recordAudioDiag('tier1');
            playFallback();
          }
        }, 2500);
        activeTier1Timer = tier1Timer;
        const p = audio.play();
        if (p && typeof p.then === 'function') {
          p.then(onPrimaryStarted).catch(() => {
            if (playbackSeq === audioPlaybackSeq) {
              recordAudioDiag('tier1');
              playFallback();
            }
          });
        }
      } catch (_) {
        recordAudioDiag('tier1');
        playFallback();
      }
    } else {
      playFallback();
    }
  }

  function ensureHost() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.cssText = 'position:fixed;z-index:2147483647;display:none;';
    shadow = hostEl.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(hostEl);
    document.addEventListener('mousedown', (e) => {
      if (hostEl && hostEl.style.display !== 'none' && e.composedPath && !e.composedPath().includes(hostEl)) closePopup();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (activePickerOpen) {
          const inPicker = typeof e.composedPath === 'function' && e.composedPath().some((n) => n?.classList?.contains?.('qf-picker'));
          if (inPicker) return;
          if (typeof activePickerClose === 'function') {
            activePickerClose();
            return;
          }
        }
        closePopup();
      }
    }, true);
    const reposition = () => {
      if (!anchor || layoutPending || hostEl.style.display === 'none') return;
      layoutPending = true;
      window.requestAnimationFrame(() => {
        layoutPending = false;
        if (hostEl.style.display !== 'none') positionPopup({
          left: anchor.left - window.scrollX, top: anchor.top - window.scrollY,
          bottom: anchor.bottom - window.scrollY,
        });
      });
    };
    window.addEventListener('scroll', reposition, { capture: true, passive: true });
    window.addEventListener('resize', reposition);
  }

  function closePopup() {
    lookupSeq++;
    lastSelection = null;
    activePickerOpen = false;
    activePickerClose = null;
    stopAudio();
    if (hostEl) hostEl.style.display = 'none';
  }

  function positionPopup(rect) {
    if (anchor) rect = {left:anchor.left-window.scrollX,top:anchor.top-window.scrollY,bottom:anchor.bottom-window.scrollY};
    const margin = 8;
    const w = Math.min(356, window.innerWidth - 24);
    let left = Math.min(Math.max(rect.left, margin), window.innerWidth - w - margin);
    hostEl.style.left = left + 'px';
    hostEl.style.top = '0px';
    hostEl.style.display = 'block';
    const h = hostEl.offsetHeight || 200;
    let top = Math.max(margin, rect.bottom + margin);
    if (top + h > window.innerHeight - margin) top = Math.max(margin, rect.top - h - margin);
    hostEl.style.top = top + 'px';
  }

  function render(html) {
    const theme = UI.resolveTheme(activeThemePref);
    shadow.innerHTML = `<style>${CSS}</style><div class="qf-card" data-theme="${theme}">${html}</div>`;
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function openPopup(sel, preset) {
    ensureHost();
    stopAudio();
    const currentSeq = ++lookupSeq;
    anchor = { left: sel.rect.left + window.scrollX, top: sel.rect.top + window.scrollY, bottom: sel.rect.bottom + window.scrollY };

    if (preset && preset.tooLong) {
      render(`<div class="qf-head"><div class="qf-term">Đoạn quá dài</div>
        <button class="qf-close" data-act="close">✕</button></div>
        <div class="qf-error">Hãy bôi đen tối đa ${MAX_PHRASE_LEN} ký tự mỗi lần nhé.</div>`);
      wireButtons(null, sel);
      positionPopup(sel.rect);
      return;
    }

    render(`<div class="qf-loading">Đang tra…</div>`);
    positionPopup(sel.rect);

    send({ type: 'LOOKUP', text: sel.text, context: sel.context, href: location.href }, (res) => {
      if (currentSeq !== lookupSeq) return;
      if (chrome.runtime.lastError || !res) {
        render(`<div class="qf-error">Không tra được. Thử lại nhé.</div>`);
        wireButtons(null, sel);
        positionPopup(sel.rect);
        return;
      }
      if (res.disabled) {
        render('<div class="qf-head"><b>Đã tắt tra từ trên trang này</b><button class="qf-close" data-act="close" aria-label="Đóng">×</button></div><button class="qf-save-btn" data-act="enable">Bật lại</button>');
        wireButtons(res, sel);
        positionPopup(sel.rect);
        return;
      }
      if (!res.ok) {
        if (res.canSaveRaw) {
          const rawData = { ...res, mode: 'word', term: res.term || sel.text, canSaveRaw: true };
          render(wordHtml(rawData, res.error || 'Chưa tra được nghĩa tự động.'));
          wireButtons(rawData, sel);
          positionPopup(sel.rect);
          return;
        }
        render(`<div class="qf-head"><div class="qf-term">${escapeHtml(sel.text)}</div>
          <button class="qf-close" data-act="close">✕</button></div>
          <div class="qf-error">${escapeHtml(res.error || 'Không tìm thấy.')}</div>
          <div class="qf-foot">
            <label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label>
          </div>`);
        wireButtons(res, sel);
        positionPopup(sel.rect);
        return;
      }
      render(res.mode === 'word' ? wordHtml(res) : phraseHtml(res));
      wireButtons(res, sel);
      positionPopup(sel.rect);
    });
  }

  // Bước 1: Quick Peek (Từ + SVG loa + IPA + POS pill + Nghĩa Việt + Destination Pill + nút Lưu)
  function wordHtml(d, warningText = '') {
    const lemma = d.lemma && d.lemma.toLowerCase() !== (d.term || '').toLowerCase()
      ? `<div class="qf-lemma">Từ gốc: ${escapeHtml(d.lemma)}</div>` : '';
    const isRawWord = Boolean(d.canSaveRaw || !(d.meaningVi || d.definitionEn));
    const meaningText = d.meaningVi || d.definitionEn || '';
    const saveLabel = isRawWord ? 'Lưu thô' : 'Lưu';
    return `<div class="qf-head"><div class="qf-term">${escapeHtml(d.term)}</div>
        <button class="qf-audio-btn qf-speak" data-act="speak" aria-label="Nghe phát âm" title="Nghe phát âm">${UI.ICONS.speaker}</button>
        <button class="qf-close" data-act="close" aria-label="Đóng">${UI.ICONS.close}</button></div>
      ${warningText ? `<div class="qf-error">${escapeHtml(warningText)}</div>` : ''}
      ${d.ipa ? `<div class="qf-ipa">${escapeHtml(d.ipa)}</div>` : ''}
      ${lemma}
      <div class="qf-posrow">
        ${d.posLabel ? `<span class="qf-pos">${escapeHtml(d.posLabel)}</span>` : ''}
        ${meaningText ? `<span class="qf-meaning">${escapeHtml(meaningText)}</span>` : ''}
      </div>
      ${isRawWord ? `<input class="qf-raw-input" id="qf-raw-meaning" type="text" placeholder="Nhập nghĩa hoặc bấm Lưu thô…" maxlength="500">` : ''}
      <div class="qf-save-zone">
        <button type="button" class="qf-dest-pill" id="qf-destination-pill" data-act="choose" aria-expanded="false">
          <span class="qf-dest-pill__ico">${UI.ICONS.folder}</span>
          <span class="qf-dest-pill__text" id="qf-destination"><span class="qf-dest-pill__folder">${UI.DEFAULT_FOLDER_NAME}</span><span class="qf-dest-pill__sep">·</span><span class="qf-dest-pill__set">${UI.DEFAULT_SET_TITLE}</span></span>
          <span class="qf-dest-pill__chev">${UI.ICONS.chevronDown}</span>
        </button>
        <div id="qf-save-container" hidden></div>
        <button class="qf-save-btn" data-act="save">${saveLabel}</button>
      </div>
      <div class="qf-status" id="qf-save-status" role="status" aria-live="polite"></div>
      <div class="qf-muted" id="qf-stats" title="Số từ bạn đã lưu qua tiện ích"></div>
      <div class="qf-actions"><button class="qf-link" data-act="study" hidden>Ôn bộ vừa lưu</button>
      <button class="qf-link" data-act="today">Hôm nay ôn gì?</button></div>
      <div class="qf-foot"><label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label></div>`;
  }

  // Tra câu dài: Bản dịch + Nút SVG loa đọc câu bằng đa tầng Audio
  function phraseHtml(d) {
    return `<div class="qf-head">
        <div class="qf-term" style="font-size:15px">Bản dịch</div>
        <button class="qf-audio-btn qf-speak" data-act="speak-phrase" aria-label="Nghe đọc toàn bộ câu" title="Nghe đọc toàn bộ câu">${UI.ICONS.speaker}</button>
        <button class="qf-close" data-act="close" aria-label="Đóng">${UI.ICONS.close}</button>
      </div>
      <div class="qf-orig">${escapeHtml(d.original || '')}</div>
      <div class="qf-trans">${escapeHtml(d.translation || '')}</div>
      <div class="qf-foot">
        <label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label>
      </div>`;
  }

  function wireButtons(data, sel) {
    if (!shadow) return;
    const seq = lookupSeq;
    let destination = { setId: '', setTitle: UI.DEFAULT_SET_TITLE, folderName: '' };
    let recentIds = [];
    let lastSavedId = null;
    let pickerCtrl = null;
    activePickerOpen = false;
    const current = () => seq === lookupSeq;
    const status = message => { if (current()) { const el = shadow.getElementById('qf-save-status'); if (el) el.textContent = message; } };
    const stats = value => { const el = shadow.getElementById('qf-stats'); if (el && value) el.textContent = `Hôm nay thêm ${value.todayAdded} từ · Đang lưu ${value.retained} từ`; };
    const closeInlinePicker = () => {
      activePickerOpen = false;
      const container = shadow.getElementById('qf-save-container');
      const pill = shadow.getElementById('qf-destination-pill');
      if (container) container.hidden = true;
      if (pill && typeof pill.setAttribute === 'function') pill.setAttribute('aria-expanded', 'false');
    };
    activePickerClose = closeInlinePicker;
    const updateDestination = () => {
      const el = shadow.getElementById('qf-destination');
      const button = shadow.querySelector('[data-act="save"]');
      const customMeaning = (shadow.getElementById('qf-raw-meaning')?.value || '').trim();
      const isRawBlank = Boolean((data?.canSaveRaw || !(data?.meaningVi || data?.definitionEn)) && !customMeaning);
      if (button) button.textContent = isRawBlank ? 'Lưu thô' : 'Lưu';
      if (el) {
        const parts = UI.formatDestinationParts(
          destination,
          cachedSetsData?.sets || [],
          cachedSetsData?.folders || [],
          cachedSetsData?.defaultTarget || null
        );
        if (parts.folderName) {
          el.innerHTML = `<span class="qf-dest-pill__folder">${escapeHtml(parts.folderName)}</span><span class="qf-dest-pill__sep">·</span><span class="qf-dest-pill__set">${escapeHtml(parts.setTitle)}</span>`;
        } else {
          el.textContent = parts.setTitle;
        }
      }
    };
    const rawInputEl = shadow.getElementById('qf-raw-meaning');
    if (rawInputEl) rawInputEl.addEventListener('input', updateDestination);
    if (data?.mode === 'word' || data?.canSaveRaw) {
      const example = sel.context || data.example;
      if (example && !data.exampleVi) request({ type: 'TRANSLATE_EXAMPLE', text: example }).then(res => {
        if (current() && res?.ok) data.exampleVi = res.translation;
      });
      request({ type: 'TARGET_GET' }).then(target => {
        if (!current() || !target?.ok) return;
        destination = {
          setId: target.setId || '',
          setTitle: target.setTitle || UI.DEFAULT_SET_TITLE,
          folderName: target.folderName || '',
        };
        if (Array.isArray(target.recentIds)) recentIds = target.recentIds;
        updateDestination();
      });
    }
    shadow.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'close') el.addEventListener('click', closePopup);

      // Phát âm đúng từ người dùng đang tra (term trước, fallback lemma)
      if (act === 'speak') el.addEventListener('click', () => {
        const termToSpeak = (data && (data.term || data.lemma)) || '';
        if (termToSpeak) {
          playAudio(termToSpeak, data.audioUrl, data.audioFallbackUrl, el, data.lemmaId || null);
        }
      });

      // Phát âm câu dài bằng audio endpoint hoặc Web Speech API
      if (act === 'speak-phrase') el.addEventListener('click', () => {
        const phraseToSpeak = (data && data.original) || '';
        if (phraseToSpeak) {
          playAudio(phraseToSpeak, data.audioUrl, null, el);
        }
      });

      if (act === 'enable') el.addEventListener('click', async () => {
        const res = await request({ type: 'ENABLE_SITE', host: location.host });
        if (current() && res?.ok) openPopup(sel, null);
      });
      if (act === 'today') el.addEventListener('click', () => request({ type: 'OPEN_TODAY' }));
      if (act === 'study') el.addEventListener('click', () => {
        if (lastSavedId) request({ type: 'OPEN_STUDY', setId: lastSavedId });
      });
      if (act === 'save') el.addEventListener('click', async () => {
        if (el.disabled) return;
        el.disabled = true;
        status('Đang lưu…');
        const customMeaning = (shadow.getElementById('qf-raw-meaning')?.value || '').trim();
        const allowRawPlaceholder = Boolean(data?.canSaveRaw || !(data?.meaningVi || data?.definitionEn));
        const sentSetId = destination.setId;
        const res = await request({
          type: 'SAVE',
          payload: {
            ...data,
            mode: 'word',
            term: data?.term || sel.text,
            customMeaning,
            allowRawPlaceholder,
            example: sel.context || data.example || '',
            setId: sentSetId,
          },
        });
        if (!current()) return;
        el.disabled = false;
        if (res?.ok) {
          lastSavedId = res.setId;
          const savedTitle = formatDestTitle(res.setTitle, !sentSetId);
          status(res.duplicate ? `Từ này đã có trong ${savedTitle}.` : `Đã lưu vào ${savedTitle}.`);
          stats(res.stats);
          const review = shadow.querySelector('[data-act="study"]');
          if (review) review.hidden = !res.setId;
          cachedSetsData = null;
        } else {
          status(res?.error || 'Chưa lưu được. Bấm Lưu để thử lại.');
          if (res?.needLogin) {
            const container = shadow.getElementById('qf-save-container');
            if (container) {
              container.hidden = false;
              container.innerHTML = '<button class="qf-link" id="qf-connect">Kết nối QuizFast để lưu</button>';
              const connectBtn = shadow.getElementById('qf-connect');
              if (connectBtn) {
                connectBtn.onclick = async () => {
                  status('Đang kết nối…');
                  const connected = await request({ type: 'AUTO_CONNECT' });
                  if (!current()) return;
                  status(connected?.ok ? 'Đã kết nối. Bấm Lưu để lưu từ này.' : connected?.error || 'Mở QuizFast và đăng nhập trước khi kết nối.');
                  if (connected?.ok) {
                    container.innerHTML = '';
                    container.hidden = true;
                  }
                };
              }
            }
          }
        }
      });
      if (act === 'choose') el.addEventListener('click', async () => {
        const container = shadow.getElementById('qf-save-container');
        const pill = shadow.getElementById('qf-destination-pill');
        if (!container) return;
        if (activePickerOpen) {
          closeInlinePicker();
          return;
        }
        activePickerOpen = true;
        container.hidden = false;
        if (pill && typeof pill.setAttribute === 'function') pill.setAttribute('aria-expanded', 'true');
        container.innerHTML = '<div class="qf-muted" style="padding:8px">Đang tải thư viện…</div>';
        const res = await request({ type: 'SETS_LIST' });
        if (!current()) return;
        if (!res?.ok) {
          container.innerHTML = `<div class="qf-error" style="padding:6px 2px">${escapeHtml(res?.error || 'Chưa tải được thư viện.')}</div>`;
          return;
        }
        cachedSetsData = res;
        stats(res.stats);
        if (typeof UI.mountDestinationPicker === 'function') {
          pickerCtrl = UI.mountDestinationPicker({
            container,
            sets: res.sets || [],
            folders: res.folders || [],
            recentIds,
            selectedId: destination.setId || '',
            defaultTarget: res.defaultTarget || null,
            onSelect: async (choice) => {
              const nextDest = {
                setId: choice.setId || '',
                setTitle: choice.setTitle || UI.DEFAULT_SET_TITLE,
                folderName: choice.folderName || '',
              };
              const saved = await request({ type: 'SET_TARGET', ...nextDest });
              if (!current()) return;
              if (saved?.ok) {
                destination = nextDest;
                if (Array.isArray(saved.recentIds)) recentIds = saved.recentIds;
                updateDestination();
                closeInlinePicker();
              } else {
                status(saved?.error || 'Chưa đổi được nơi lưu.');
              }
            },
            onCreateSet: async ({ title, folderId }) => {
              const created = await request({ type: 'SET_CREATE', title, folderId: folderId || null });
              if (!current()) return { ok: false };
              if (created?.ok && created.set) {
                const folder = (res.folders || []).find((f) => (created.set.folderIds || []).includes(f.id));
                const nextDest = { setId: created.set.id, setTitle: created.set.title, folderName: folder?.name || '' };
                const saved = await request({ type: 'SET_TARGET', ...nextDest });
                if (!current()) return { ok: false };
                if (!saved?.ok) {
                  cachedSetsData = null;
                  return { ok: false, error: saved?.error || 'Đã tạo bộ nhưng chưa chọn được làm nơi lưu.' };
                }
                destination = nextDest;
                if (Array.isArray(saved.recentIds)) recentIds = saved.recentIds;
                cachedSetsData = null;
                updateDestination();
                closeInlinePicker();
                return { ok: true };
              }
              return { ok: false, error: created?.error || 'Chưa tạo được bộ từ.' };
            },
            onRefresh: async () => {
              const fresh = await request({ type: 'SETS_LIST' });
              if (current() && fresh?.ok && pickerCtrl) {
                cachedSetsData = fresh;
                pickerCtrl.update({ sets: fresh.sets || [], folders: fresh.folders || [], defaultTarget: fresh.defaultTarget || null });
              }
            },
            onClose: closeInlinePicker,
          });
          pickerCtrl.focusSearch();
          positionPopup(sel.rect);
        }
      });

      if (act === 'disable') el.addEventListener('change', () => {
        if (el.checked) {
          chrome.runtime.sendMessage({ type: 'DISABLE_SITE', host: location.host }, () => closePopup());
        }
      });
    });
  }

  // ---------- Flow A: Floating 1-click Import FAB on quizlet.com study set pages ----------
  function mountQuizletImportFab() {
    if (!isTopFrame || !isQuizletStudySetPath()) return;
    if (typeof document.getElementById === 'function' && document.getElementById('quizfast-import-fab-host')) return;
    if (!document.documentElement || typeof document.createElement !== 'function') return;

    const fabHost = document.createElement('div');
    fabHost.id = 'quizfast-import-fab-host';
    fabHost.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483646;';
    const fabShadow = fabHost.attachShadow({ mode: 'open' });
    fabShadow.innerHTML = `
      <style>
        :host { all: initial; }
        .qf-fab-wrap {
          font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
          display: flex; flex-direction: column; align-items: flex-end; gap: 6px;
        }
        .qf-fab-pill {
          display: inline-flex; align-items: center; gap: 6px;
          background: #c0392b; color: #ffffff; border-radius: 999px;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
          padding: 4px 6px 4px 14px;
        }
        .qf-fab-pill.success { background: #15803d; }
        .qf-fab-btn {
          background: transparent; border: none; color: #ffffff;
          font-size: 13.5px; font-weight: 700; cursor: pointer;
          padding: 6px 4px; white-space: nowrap; line-height: 1.2;
        }
        .qf-fab-btn:disabled { opacity: 0.78; cursor: wait; }
        .qf-fab-close {
          background: rgba(255, 255, 255, 0.18); border: none; color: #ffffff;
          width: 24px; height: 24px; border-radius: 50%; cursor: pointer;
          font-size: 15px; line-height: 1; display: inline-flex;
          align-items: center; justify-content: center;
        }
        .qf-fab-close:hover { background: rgba(255, 255, 255, 0.3); }
        .qf-fab-msg {
          display: none; max-width: 300px; background: #141a2e; color: #eef1ff;
          border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 10px;
          padding: 8px 12px; font-size: 12.5px; line-height: 1.45;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
        }
        .qf-fab-msg.show { display: block; }
        .qf-fab-msg a { color: #ffb3ab; font-weight: 600; text-decoration: underline; margin-left: 4px; }
      </style>
      <div class="qf-fab-wrap">
        <div class="qf-fab-msg" id="qf-fab-msg" role="status" aria-live="polite"></div>
        <div class="qf-fab-pill" id="qf-fab-pill">
          <button type="button" class="qf-fab-btn" id="qf-fab-import">Nhập vào QuizFast</button>
          <button type="button" class="qf-fab-close" id="qf-fab-dismiss" aria-label="Đóng" title="Ẩn nút này">×</button>
        </div>
      </div>
    `;
    document.documentElement.appendChild(fabHost);

    const pillEl = fabShadow.getElementById('qf-fab-pill');
    const importBtn = fabShadow.getElementById('qf-fab-import');
    const dismissBtn = fabShadow.getElementById('qf-fab-dismiss');
    const msgEl = fabShadow.getElementById('qf-fab-msg');
    let importedOpenUrl = '';

    const showMsg = (htmlText) => {
      if (!msgEl) return;
      msgEl.innerHTML = htmlText;
      msgEl.classList.add('show');
    };
    const clearMsg = () => {
      if (!msgEl) return;
      msgEl.textContent = '';
      msgEl.classList.remove('show');
    };

    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        if (typeof fabHost.remove === 'function') fabHost.remove();
        else fabHost.style.display = 'none';
      });
    }

    if (importBtn) {
      importBtn.addEventListener('click', async () => {
        if (importedOpenUrl) {
          window.open(importedOpenUrl, '_blank', 'noopener');
          return;
        }
        clearMsg();
        const extracted = extractQuizletSetFromPage();
        if (!extracted.ok || !extracted.cards || extracted.cards.length === 0) {
          showMsg(escapeHtml(extracted.error || 'Không tìm thấy thẻ từ trên trang này'));
          return;
        }
        importBtn.disabled = true;
        importBtn.textContent = `Đang nhập ${extracted.cards.length} từ...`;
        const res = await request({
          type: 'IMPORT_QUIZLET_SET',
          title: extracted.title,
          cards: extracted.cards,
          sourceUrl: location.href,
        });
        importBtn.disabled = false;
        if (res && res.ok) {
          const count = res.count || extracted.cards.length;
          importedOpenUrl = res.openUrl || 'https://quizfast.nntz.tech/home';
          if (pillEl) pillEl.classList.add('success');
          importBtn.textContent = `✓ Đã nhập ${count} từ — Mở học`;
          if (res.warning) {
            showMsg(escapeHtml(res.warning));
          } else {
            clearMsg();
          }
          return;
        }
        importBtn.textContent = 'Nhập vào QuizFast';
        if (res && (res.needsAuth || res.needLogin)) {
          showMsg('Hãy kết nối tài khoản trong icon QuizFast <a href="https://quizfast.nntz.tech" target="_blank" rel="noopener noreferrer">Mở QuizFast</a>');
        } else {
          showMsg(escapeHtml((res && res.error) || 'Không thể nhập học phần. Thử lại sau.'));
        }
      });
    }
  }

  mountQuizletImportFab();

  // Re-sync Quizlet FAB across SPA client-side route transitions
  if (isTopFrame && isQuizletHost) {
    let lastQuizletPath = location.pathname;
    const syncQuizletFabForRoute = () => {
      if (location.pathname === lastQuizletPath) return;
      lastQuizletPath = location.pathname;
      const existing = typeof document.getElementById === 'function'
        ? document.getElementById('quizfast-import-fab-host')
        : null;
      const isSetPageNow = /^\/(?:[a-z]{2}\/)?\d+/i.test(location.pathname || '');
      if (existing && typeof existing.remove === 'function') existing.remove();
      if (isSetPageNow) mountQuizletImportFab();
    };
    window.addEventListener('popstate', syncQuizletFabForRoute);
    if (typeof history !== 'undefined') {
      for (const method of ['pushState', 'replaceState']) {
        if (typeof history[method] === 'function') {
          const orig = history[method].bind(history);
          history[method] = function (...args) {
            const ret = orig(...args);
            syncQuizletFabForRoute();
            return ret;
          };
        }
      }
    }
    if (typeof setInterval === 'function') {
      setInterval(syncQuizletFabForRoute, 1500);
    }
  }
})();
