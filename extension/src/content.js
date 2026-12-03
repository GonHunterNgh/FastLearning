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

  const isProdQuizFast = location.origin === 'https://quizfast.nntz.tech';
  const isTopFrame = (!window.top || window === window.top);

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

  // Lắng nghe yêu cầu đọc auth từ background: chỉ phản hồi trên production QuizFast, top frame và tới đúng extension sender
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
      let nodeText = range.startContainer && range.startContainer.textContent ? range.startContainer.textContent : '';
      if (!nodeText || nodeText.trim().length < 30) {
        let parent = range.startContainer && range.startContainer.parentElement;
        while (parent && !/^(P|DIV|LI|ARTICLE|SECTION|BLOCKQUOTE|H[1-6])$/i.test(parent.tagName) && parent !== document.body) {
          parent = parent.parentElement;
        }
        if (parent && parent.textContent) {
          nodeText = parent.textContent;
        }
      }
      if (nodeText && nodeText.includes(text)) {
        const idx = nodeText.indexOf(text);
        let s = idx;
        while (s > 0 && !/[.!?\n]/.test(nodeText[s - 1])) s--;
        let e = idx + text.length;
        while (e < nodeText.length && !/[.!?\n]/.test(nodeText[e])) e++;
        context = nodeText.slice(s, Math.min(e + 1, nodeText.length)).trim().slice(0, 300) || text;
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

  // ---------- Popup (Shadow DOM) ----------
  const CSS = `
    :host { all: initial; }
    .qf-card {
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      background: #141a2e; color: #eef1ff; border-radius: 14px;
      box-shadow: 0 12px 40px rgba(0,0,0,.45); border: 1px solid rgba(255,255,255,.08);
      width: 330px; max-width: calc(100vw - 24px); padding: 14px 16px; box-sizing: border-box;
      font-size: 13.5px; line-height: 1.5; max-height:calc(100vh - 24px);overflow:auto;overscroll-behavior:contain;
      overflow-wrap:anywhere;
    }
    button:focus-visible, select:focus-visible, input:focus-visible { outline:2px solid #f49b94;outline-offset:2px; }
    button { min-height:36px; }
    .qf-muted {font-size:12px;color:#b8c2df;margin:8px 0;}
    .qf-link {background:none;border:0;color:#ffc0b9;cursor:pointer;padding:5px 0;}
    .qf-actions { display:flex;gap:12px;flex-wrap:wrap;
    }
    .qf-head { display:flex; align-items:center; gap:8px; }
    .qf-term { font-size: 19px; font-weight: 700; flex:1; word-break: break-word; }
    .qf-speak { background:none;border:none;cursor:pointer;font-size:16px;padding:2px 4px;color:#cdd6ff;transition:transform .15s, color .15s; }
    .qf-speak:hover { transform: scale(1.15); color: #fff; }
    .qf-speak.playing { color: #38bdf8; transform: scale(1.2); }
    .qf-close { background:none;border:none;cursor:pointer;color:#9aa3c7;font-size:15px;padding:2px 4px; }
    .qf-close:hover { color:#fff; }
    .qf-ipa { color:#9aa3c7; margin-top: 2px; font-size: 12.5px; }
    .qf-lemma { color:#ffb3ab; font-size: 11.5px; margin-top: 2px; }
    .qf-posrow { display:flex; align-items:center; gap:8px; margin-top: 8px; }
    .qf-pos { background:#2a3358; color:#cdd6ff; border-radius: 6px; padding: 1px 7px; font-size: 11.5px; font-weight: 600; }
    .qf-meaning { font-weight: 600; font-size: 14px; color:#ffffff; }
    .qf-orig { color:#c6cdea; font-size: 12.5px; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
    .qf-trans { margin-top: 8px; font-size: 14.5px; font-weight: 500; }
    .qf-foot { display:flex; align-items:center; gap:8px; margin-top: 12px; }
    .qf-disable { display:flex; align-items:center; gap:5px; color:#9aa3c7; font-size:11.5px; flex:1; cursor:pointer; }
    .qf-save-btn { background:#e63329; color:#fff; border:none; border-radius: 8px; padding: 7px 12px;
      font-weight: 600; cursor: pointer; font-size: 12.5px; transition: background .15s; }
    .qf-save-btn:hover { background:#d42c22; }
    .qf-save-btn:disabled { opacity:.65; cursor: default; }

    /* Form lưu chi tiết (Step 2) */
    .qf-save-panel { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.1); }
    .qf-ex-box { background: rgba(255,255,255,.05); border-left: 3px solid #e63329; padding: 6px 9px;
      border-radius: 4px; font-size: 12px; color: #d0d7ee; margin-bottom: 9px; line-height: 1.4; }
    .qf-label { font-size: 11.5px; font-weight: 600; color: #a5b0d6; margin-bottom: 3px; display: block; }
    .qf-select { width: 100%; box-sizing: border-box; background: #202844; color: #eef1ff; border: 1px solid #3d4a75;
      border-radius: 7px; padding: 6px 8px; font-size: 12.5px; margin-bottom: 8px; outline: none; }
    .qf-btn-row { display: flex; gap: 8px; margin-top: 4px; }
    .qf-btn-cancel { flex: 1; background: #2a3358; color: #cdd6ff; border: none; border-radius: 8px;
      padding: 7px; font-weight: 600; font-size: 12px; cursor: pointer; }
    .qf-btn-confirm { flex: 2; background: #e63329; color: #fff; border: none; border-radius: 8px;
      padding: 7px; font-weight: 600; font-size: 12px; cursor: pointer; }
    .qf-btn-confirm:disabled { opacity: .65; cursor: default; }
    .qf-status { font-size: 12px; margin-top: 6px; text-align: center; }
    .qf-status.ok { color: #4ade80; }
    .qf-status.warn { color: #facc15; }
    .qf-status.err { color: #f87171; }

    .qf-loading, .qf-error { color:#c6cdea; padding: 6px 0; font-size: 13px; }
    .qf-error { color:#ffb3ab; }
    .qf-raw-input { width: 100%; box-sizing: border-box; background: #202844; color: #eef1ff; border: 1px solid #3d4a75;
      border-radius: 7px; padding: 6px 8px; font-size: 12.5px; margin: 6px 0 8px; outline: none; }
    .qf-raw-input:focus { border-color: #e63329; }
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
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopup(); }, true);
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
    stopAudio();
    if (hostEl) hostEl.style.display = 'none';
  }

  function positionPopup(rect) {
    if (anchor) rect = {left:anchor.left-window.scrollX,top:anchor.top-window.scrollY,bottom:anchor.bottom-window.scrollY};
    const margin = 8;
    const w = Math.min(330, window.innerWidth - 24);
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
    shadow.innerHTML = `<style>${CSS}</style><div class="qf-card">${html}</div>`;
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

  // Bước 1: Quick Peek (Chỉ hiện Từ + 🔊 + IPA + Nghĩa Việt + Nút Thêm)
  function wordHtml(d, warningText = '') {
    const lemma = d.lemma && d.lemma.toLowerCase() !== (d.term || '').toLowerCase()
      ? `<div class="qf-lemma">Từ gốc: ${escapeHtml(d.lemma)}</div>` : '';
    const isRawWord = Boolean(d.canSaveRaw || !(d.meaningVi || d.definitionEn));
    const meaningText = d.meaningVi || d.definitionEn || '';
    const saveLabel = isRawWord ? 'Lưu thô vào import' : 'Lưu vào import';
    return `<div class="qf-head"><div class="qf-term">${escapeHtml(d.term)}</div>
        <button class="qf-speak" data-act="speak" title="Nghe phát âm chuẩn (🔊)">🔊</button>
        <button class="qf-close" data-act="close">✕</button></div>
      ${warningText ? `<div class="qf-error">${escapeHtml(warningText)}</div>` : ''}
      ${d.ipa ? `<div class="qf-ipa">${escapeHtml(d.ipa)}</div>` : ''}
      ${lemma}
      <div class="qf-posrow">
        ${d.posLabel ? `<span class="qf-pos">${escapeHtml(d.posLabel)}</span>` : ''}
        ${meaningText ? `<span class="qf-meaning">${escapeHtml(meaningText)}</span>` : ''}
      </div>
      ${isRawWord ? `<input class="qf-raw-input" id="qf-raw-meaning" type="text" placeholder="Nhập nghĩa hoặc bấm Lưu thô…" maxlength="500">` : ''}
      <div class="qf-muted" id="qf-destination">import từ extension / import</div>
      <div class="qf-actions"><button class="qf-save-btn" data-act="save">${saveLabel}</button>
      <button class="qf-link" data-act="choose">Đổi nơi lưu</button></div>
      <div id="qf-save-container"></div>
      <div class="qf-status" id="qf-save-status" role="status" aria-live="polite"></div>
      <div class="qf-muted" id="qf-stats" title="Số liệu bắt đầu từ phiên bản 1.6"></div>
      <div class="qf-actions"><button class="qf-link" data-act="study" hidden>Ôn bộ vừa lưu</button>
      <button class="qf-link" data-act="today">Hôm nay ôn gì?</button></div>
      <div class="qf-foot"><label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label></div>`;
  }

  // Tra câu dài: Bản dịch + Nút 🔊 đọc câu bằng đa tầng Audio
  function phraseHtml(d) {
    return `<div class="qf-head">
        <div class="qf-term" style="font-size:15px">Bản dịch</div>
        <button class="qf-speak" data-act="speak-phrase" title="Nghe đọc toàn bộ câu">🔊</button>
        <button class="qf-close" data-act="close">✕</button>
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
    let destination = { setId: '', setTitle: 'import' };
    let lastSavedId = null;
    const current = () => seq === lookupSeq;
    const status = message => { if (current()) { const el = shadow.getElementById('qf-save-status'); if (el) el.textContent = message; } };
    const stats = value => { const el = shadow.getElementById('qf-stats'); if (el && value) el.textContent = `Hôm nay thêm ${value.todayAdded} từ · Đang lưu ${value.retained} từ`; };
    const updateDestination = () => {
      const el = shadow.getElementById('qf-destination');
      const button = shadow.querySelector('[data-act="save"]');
      const customMeaning = (shadow.getElementById('qf-raw-meaning')?.value || '').trim();
      const isRawBlank = Boolean((data?.canSaveRaw || !(data?.meaningVi || data?.definitionEn)) && !customMeaning);
      if (button) button.textContent = `${isRawBlank ? 'Lưu thô vào' : 'Lưu vào'} ${destination.setTitle || 'import'}`;
      if (el) el.textContent = destination.setId ? destination.setTitle : 'import từ extension / import';
    };
    const rawInputEl = shadow.getElementById('qf-raw-meaning');
    if (rawInputEl) rawInputEl.addEventListener('input', updateDestination);
    if (data?.mode === 'word' || data?.canSaveRaw) {
      const example=sel.context || data.example;
      if (example && !data.exampleVi) request({type:'TRANSLATE_EXAMPLE',text:example}).then(res=>{
        if (current() && res?.ok) data.exampleVi=res.translation;
      });
      request({ type: 'TARGET_GET' }).then(target => {
        if (!current() || !target?.ok) return;
        destination = target;
        updateDestination();
      });
      request({type:'SETS_LIST'}).then(library=>{
        if (current() && library?.ok) { cachedSetsData=library;stats(library.stats); }
      });
    }
    shadow.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'close') el.addEventListener('click', closePopup);

      // Phát âm từ đơn: ưu tiên mp3 từ điển -> QuizFast TTS -> Web Speech API
      if (act === 'speak') el.addEventListener('click', () => {
        const termToSpeak = (data && (data.lemma || data.term)) || '';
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
        const res = await request({
          type: 'SAVE',
          payload: {
            ...data,
            mode: 'word',
            term: data?.term || sel.text,
            customMeaning,
            allowRawPlaceholder,
            example: sel.context || data.example || '',
            setId: destination.setId,
          },
        });
        if (!current()) return;
        el.disabled = false;
        if (res?.ok) {
          lastSavedId = res.setId;
          status(res.duplicate ? `Từ này đã có trong ${res.setTitle}.` : `Đã lưu vào ${res.setTitle}.`);
          stats(res.stats);
          const review = shadow.querySelector('[data-act="study"]');
          if (review) review.hidden = !res.setId;
          cachedSetsData = null;
        } else {
          status(res?.error || 'Chưa lưu được. Bấm Lưu để thử lại.');
          if (res?.needLogin) {
            const container = shadow.getElementById('qf-save-container');
            container.innerHTML = '<button class="qf-link" id="qf-connect">Kết nối QuizFast để lưu</button>';
            shadow.getElementById('qf-connect').onclick = async () => {
              status('Đang kết nối…');
              const connected = await request({type:'AUTO_CONNECT'});
              if (!current()) return;
              status(connected?.ok ? 'Đã kết nối. Bấm Lưu để lưu từ này.' : connected?.error || 'Mở QuizFast và đăng nhập trước khi kết nối.');
              if (connected?.ok) container.innerHTML = '';
            };
          }
        }
      });
      if (act === 'choose') el.addEventListener('click', async () => {
        const container = shadow.getElementById('qf-save-container');
        container.innerHTML = '<div class="qf-muted">Đang tải thư viện…</div>';
        const res = await request({type:'SETS_LIST'});
        if (!current()) return;
        if (!res?.ok) { container.textContent = res?.error || 'Chưa tải được thư viện. Bấm Đổi nơi lưu để thử lại.'; return; }
        cachedSetsData = res;
        stats(res.stats);
        container.innerHTML = '<label class="qf-label" for="qf-search">Tìm bộ từ</label><input class="qf-select" id="qf-search" type="search" placeholder="Tên bộ từ"><select class="qf-select" id="qf-target" aria-label="Nơi lưu"></select>';
        const select = shadow.getElementById('qf-target');
        const search = shadow.getElementById('qf-search');
        const fill = () => {
          const sets = res.sets.filter(s => s.title.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()));
          const grouped = new Set();
          let html = '<option value="">import từ extension / import (mặc định)</option>';
          for (const folder of res.folders || []) {
            const members = sets.filter(s => s.folderIds.includes(folder.id));
            if (!members.length) continue;
            html += `<optgroup label="${escapeHtml(folder.name)}">${members.map(s => { grouped.add(s.id); return `<option value="${escapeHtml(s.id)}">${escapeHtml(s.title)} (${s.cards} từ)</option>`; }).join('')}</optgroup>`;
          }
          html += sets.filter(s => !grouped.has(s.id)).map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.title)} (${s.cards} từ)</option>`).join('');
          select.innerHTML = html;
          select.value = destination.setId || '';
        };
        fill(); search.oninput = fill;
        select.onchange = async () => {
          const set = res.sets.find(s => s.id === select.value);
          destination = { setId: set?.id || '', setTitle: set?.title || 'import' };
          const saved = await request({ type:'SET_TARGET', ...destination });
          if (current() && saved?.ok) { updateDestination(); container.innerHTML = ''; }
        };
      });

      if (act === 'disable') el.addEventListener('change', () => {
        if (el.checked) {
          chrome.runtime.sendMessage({ type: 'DISABLE_SITE', host: location.host }, () => closePopup());
        }
      });
    });
  }
})();
