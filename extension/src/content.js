/**
 * QuizFast Extension — content script (v1.5.0)
 * Bôi đen từ/câu -> bấm phím Ctrl -> popup tra cứu hiện ngay tại vị trí bôi đen.
 * Popup vẽ trong Shadow DOM để không bị CSS của trang đè, và không đè CSS trang.
 *
 * Nâng cấp v1.5:
 * 1. Tự động đồng bộ tài khoản & cookies khi lướt web QuizFast (hỗ trợ auto-connect không mở tab).
 * 2. Đọc âm thanh đa tầng (US MP3 -> Google Human TTS -> Web Speech API giọng tự nhiên).
 *    Nghe được cả phát âm từ vựng, câu ví dụ và bản dịch câu dài.
 * 3. Đảm bảo luôn hiện danh sách bộ từ (tự bù bộ mặc định nếu trống, fallback an toàn khi lọc thư mục, tạo bộ mới tại chỗ).
 */
(() => {
  'use strict';

  // Tự động đồng bộ tài khoản & cookies khi người dùng mở trang QuizFast
  if (location.hostname === 'quizfast.nntz.tech' || location.hostname.endsWith('.nntz.tech') || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    try {
      const token = localStorage.getItem('quizfast_token_v1');
      const userStr = localStorage.getItem('quizfast_user_v1');
      if (token) {
        document.cookie = `quizfast_token_v1=${encodeURIComponent(token)}; path=/; max-age=31536000; SameSite=Lax`;
        chrome.runtime.sendMessage({
          type: 'SYNC_QUIZFAST_ACCOUNT',
          token,
          user: userStr ? JSON.parse(userStr) : null,
          origin: location.origin,
        });
      }
    } catch (_) {}
  }

  // Lắng nghe yêu cầu đọc auth từ background/popup
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'GET_QUIZFAST_AUTH') {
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
  let lookupSeq = 0; // Chống race condition khi bôi đen liên tiếp

  // Cache danh sách thư mục & bộ từ
  let cachedSetsData = null; // { folders, sets }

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
      font-size: 13.5px; line-height: 1.45;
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
  `;

  function stopAudio() {
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.currentTime = 0; } catch (_) {}
      activeAudio = null;
    }
    try {
      if (window.speechSynthesis && window.speechSynthesis.speaking) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
    if (shadow) {
      shadow.querySelectorAll('.qf-speak.playing').forEach((btn) => btn.classList.remove('playing'));
    }
  }

  // Phát âm đa tầng: Primary MP3 -> Google Human TTS MP3 -> Web Speech API
  function playAudio(text, primaryUrl, fallbackUrl, btnEl) {
    stopAudio();
    if (btnEl) btnEl.classList.add('playing');

    const done = () => {
      if (btnEl) btnEl.classList.remove('playing');
    };

    function tryWebSpeech() {
      try {
        if (!window.speechSynthesis) { done(); return; }
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-US';
        u.rate = 0.92;
        const voices = window.speechSynthesis.getVoices();
        const usVoice = voices.find((v) => v.lang.startsWith('en') && (v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha') || v.name.includes('Alex')));
        if (usVoice) u.voice = usVoice;
        u.onend = done;
        u.onerror = done;
        window.speechSynthesis.speak(u);
      } catch (_) {
        done();
      }
    }

    if (primaryUrl) {
      try {
        activeAudio = new Audio(primaryUrl);
        activeAudio.onended = done;
        activeAudio.onerror = () => {
          if (fallbackUrl && fallbackUrl !== primaryUrl) {
            try {
              activeAudio = new Audio(fallbackUrl);
              activeAudio.onended = done;
              activeAudio.onerror = tryWebSpeech;
              activeAudio.play().catch(tryWebSpeech);
            } catch (_) {
              tryWebSpeech();
            }
          } else {
            tryWebSpeech();
          }
        };
        activeAudio.play().catch(() => {
          if (fallbackUrl && fallbackUrl !== primaryUrl) {
            try {
              activeAudio = new Audio(fallbackUrl);
              activeAudio.onended = done;
              activeAudio.onerror = tryWebSpeech;
              activeAudio.play().catch(tryWebSpeech);
            } catch (_) {
              tryWebSpeech();
            }
          } else {
            tryWebSpeech();
          }
        });
      } catch (_) {
        tryWebSpeech();
      }
    } else {
      tryWebSpeech();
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
    window.addEventListener('scroll', () => closePopup(), { capture: true, passive: true });
    window.addEventListener('resize', () => closePopup());
  }

  function closePopup() {
    stopAudio();
    if (hostEl) hostEl.style.display = 'none';
  }

  function positionPopup(rect) {
    const margin = 8;
    const w = 330;
    let left = Math.min(Math.max(rect.left, margin), window.innerWidth - w - margin);
    hostEl.style.left = left + 'px';
    hostEl.style.top = '0px';
    hostEl.style.display = 'block';
    const h = hostEl.offsetHeight || 200;
    let top = rect.bottom + margin;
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

    chrome.runtime.sendMessage({ type: 'LOOKUP', text: sel.text, context: sel.context, href: location.href }, (res) => {
      if (currentSeq !== lookupSeq) return;
      if (chrome.runtime.lastError || !res) {
        render(`<div class="qf-error">Không tra được. Thử lại nhé.</div>`);
        wireButtons(null, sel);
        positionPopup(sel.rect);
        return;
      }
      if (res.disabled) { closePopup(); return; }
      if (!res.ok) {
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
  function wordHtml(d) {
    const lemma = d.lemma && d.lemma.toLowerCase() !== (d.term || '').toLowerCase()
      ? `<div class="qf-lemma">Từ gốc: ${escapeHtml(d.lemma)}</div>` : '';
    return `<div class="qf-head"><div class="qf-term">${escapeHtml(d.term)}</div>
        <button class="qf-speak" data-act="speak" title="Nghe phát âm chuẩn (🔊)">🔊</button>
        <button class="qf-close" data-act="close">✕</button></div>
      ${d.ipa ? `<div class="qf-ipa">${escapeHtml(d.ipa)}</div>` : ''}
      ${lemma}
      <div class="qf-posrow">
        ${d.posLabel ? `<span class="qf-pos">${escapeHtml(d.posLabel)}</span>` : ''}
        <span class="qf-meaning">${escapeHtml(d.meaningVi || d.definitionEn || '')}</span>
      </div>
      <div id="qf-save-container"></div>
      <div class="qf-foot" id="qf-foot-bar">
        <label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label>
        <button class="qf-save-btn" data-act="open-save">+ Thêm vào bộ từ</button>
      </div>`;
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

  // Lấy dữ liệu thư mục & bộ từ
  async function fetchSets(forceRefresh = false) {
    if (!forceRefresh && cachedSetsData) return cachedSetsData;
    const res = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'SETS_LIST' }, (r) => resolve(r));
    });
    if (res && res.ok && Array.isArray(res.sets)) {
      cachedSetsData = res;
      return res;
    }
    return null;
  }

  // Đọc cấu hình sticky đã lưu
  async function getStickySelection() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['qf_last_folder_id', 'qf_last_set_id'], (st) => resolve(st || {}));
    });
  }

  // Bước 2: Bung form lưu chi tiết (Hiện câu ví dụ + Dropdown chọn Folder & Set + nút Tạo bộ mới)
  async function openSavePanel(data, sel) {
    const container = shadow.getElementById('qf-save-container');
    const footBar = shadow.getElementById('qf-foot-bar');
    if (!container) return;
    if (footBar) footBar.style.display = 'none';

    container.innerHTML = `<div class="qf-save-panel">
      <div class="qf-loading">Đang tải danh sách bộ từ…</div>
    </div>`;
    positionPopup(sel.rect);

    let setsData = await fetchSets();
    if (!setsData || !Array.isArray(setsData.sets)) {
      container.innerHTML = `<div class="qf-save-panel">
        <div class="qf-error">Cần kết nối tài khoản QuizFast để lưu từ. Bấm icon extension để kết nối nhé.</div>
        <div class="qf-btn-row">
          <button class="qf-btn-cancel" data-act="cancel-save">Đóng</button>
        </div>
      </div>`;
      wireSaveButtons(data, sel);
      positionPopup(sel.rect);
      return;
    }

    let { folders = [], sets = [] } = setsData;

    // Tự động tạo bộ "Từ vựng từ web" nếu tài khoản chưa có bộ nào
    if (!sets.length) {
      const created = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'SET_CREATE', title: 'Từ vựng từ web' }, (r) => resolve(r));
      });
      if (created && created.ok && created.set) {
        sets = [created.set];
        cachedSetsData = { folders, sets };
      }
    }

    const sticky = await getStickySelection();
    let selectedFolderId = sticky.qf_last_folder_id || '';
    let selectedSetId = sticky.qf_last_set_id || '';

    if (selectedFolderId && !folders.some((f) => f.id === selectedFolderId)) {
      selectedFolderId = '';
    }
    if (selectedSetId && !sets.some((s) => s.id === selectedSetId)) {
      selectedSetId = '';
    }
    if (!selectedSetId && sets.length > 0) {
      selectedSetId = sets[0].id;
    }

    const exampleSentence = sel.context || data.example || '';

    function renderPanel() {
      let filteredSets = sets;
      if (selectedFolderId) {
        const matching = sets.filter((s) => (s.folderIds || []).includes(selectedFolderId));
        filteredSets = matching.length > 0 ? matching : sets;
      }
      if (!filteredSets.some((s) => s.id === selectedSetId) && filteredSets.length > 0) {
        selectedSetId = filteredSets[0].id;
      }

      container.innerHTML = `<div class="qf-save-panel">
        ${exampleSentence ? `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:3px;">
            <span class="qf-label" style="margin-bottom:0">Câu ví dụ:</span>
            <button class="qf-speak" id="qf-speak-ex" title="Nghe đọc câu ví dụ" style="font-size:12px;padding:1px 4px;">🔊 Nghe câu</button>
          </div>
          <div class="qf-ex-box">"${escapeHtml(exampleSentence)}"</div>
        ` : ''}

        <span class="qf-label">Thư mục:</span>
        <select class="qf-select" id="qf-folder-select">
          <option value="" ${!selectedFolderId ? 'selected' : ''}>[Tất cả / Chưa có thư mục]</option>
          ${folders.map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === selectedFolderId ? 'selected' : ''}>📁 ${escapeHtml(f.name)}</option>`).join('')}
        </select>

        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:3px;">
          <span class="qf-label" style="margin-bottom:0">Bộ từ vựng:</span>
          <button id="qf-btn-inline-new-set" style="background:none;border:none;color:#ff8a7a;font-size:11.5px;cursor:pointer;padding:0;font-weight:600;">＋ Bộ mới</button>
        </div>
        <div id="qf-inline-new-box" hidden style="margin-bottom:8px;background:rgba(255,255,255,.06);padding:8px;border-radius:7px;">
          <input id="qf-inline-new-title" placeholder="Tên bộ từ mới…" style="width:100%;box-sizing:border-box;background:#141a2e;color:#fff;border:1px solid #3d4a75;border-radius:6px;padding:5px 7px;font-size:12px;margin-bottom:6px;">
          <button id="qf-inline-create-btn" style="width:100%;background:#e63329;color:#fff;border:none;border-radius:6px;padding:6px;font-size:11.5px;font-weight:600;cursor:pointer;">Tạo bộ &amp; Chọn ngay</button>
        </div>

        <select class="qf-select" id="qf-set-select">
          ${filteredSets.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === selectedSetId ? 'selected' : ''}>🗂️ ${escapeHtml(s.title)} (${s.cards || 0} thẻ)</option>`).join('')}
        </select>

        <div class="qf-btn-row">
          <button class="qf-btn-cancel" data-act="cancel-save">Hủy</button>
          <button class="qf-btn-confirm" data-act="confirm-save">Xác nhận lưu</button>
        </div>
        <div class="qf-status" id="qf-save-status"></div>
      </div>`;

      // Event listener cho Folder select
      const folderSelect = shadow.getElementById('qf-folder-select');
      if (folderSelect) {
        folderSelect.addEventListener('change', (e) => {
          selectedFolderId = e.target.value;
          renderPanel();
        });
      }

      // Event listener cho Set select
      const setSelect = shadow.getElementById('qf-set-select');
      if (setSelect) {
        setSelect.addEventListener('change', (e) => {
          selectedSetId = e.target.value;
        });
      }

      // Nút tạo bộ từ mới trực tiếp ngay trong ô tooltip
      const btnInlineNew = shadow.getElementById('qf-btn-inline-new-set');
      const boxInlineNew = shadow.getElementById('qf-inline-new-box');
      if (btnInlineNew && boxInlineNew) {
        btnInlineNew.addEventListener('click', () => {
          boxInlineNew.hidden = !boxInlineNew.hidden;
          positionPopup(sel.rect);
        });
      }

      const btnInlineCreate = shadow.getElementById('qf-inline-create-btn');
      const inputInlineTitle = shadow.getElementById('qf-inline-new-title');
      if (btnInlineCreate && inputInlineTitle) {
        btnInlineCreate.addEventListener('click', async () => {
          const title = inputInlineTitle.value.trim();
          if (!title) return;
          btnInlineCreate.disabled = true;
          btnInlineCreate.textContent = 'Đang tạo…';
          const res = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'SET_CREATE', title, folderId: selectedFolderId || null }, (r) => resolve(r));
          });
          btnInlineCreate.disabled = false;
          btnInlineCreate.textContent = 'Tạo bộ & Chọn ngay';
          if (res && res.ok && res.set) {
            sets.unshift(res.set);
            cachedSetsData = { folders, sets };
            selectedSetId = res.set.id;
            boxInlineNew.hidden = true;
            renderPanel();
          }
        });
      }

      // Phát âm câu ví dụ
      const speakExBtn = shadow.getElementById('qf-speak-ex');
      if (speakExBtn && exampleSentence) {
        speakExBtn.addEventListener('click', () => {
          const exTtsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=en&client=tw-ob&q=${encodeURIComponent(exampleSentence.slice(0, 200))}`;
          playAudio(exampleSentence, exTtsUrl, null, speakExBtn);
        });
      }

      wireSaveButtons(data, sel, () => selectedSetId, () => selectedFolderId, exampleSentence);
      positionPopup(sel.rect);
    }

    renderPanel();
  }

  function wireSaveButtons(data, sel, getSetId, getFolderId, exampleSentence) {
    const cancelBtn = shadow.querySelector('[data-act="cancel-save"]');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        const container = shadow.getElementById('qf-save-container');
        const footBar = shadow.getElementById('qf-foot-bar');
        if (container) container.innerHTML = '';
        if (footBar) footBar.style.display = 'flex';
        positionPopup(sel.rect);
      });
    }

    const confirmBtn = shadow.querySelector('[data-act="confirm-save"]');
    if (confirmBtn && getSetId) {
      confirmBtn.addEventListener('click', async () => {
        const targetSetId = getSetId();
        const targetFolderId = getFolderId ? getFolderId() : '';
        if (!targetSetId) return;

        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Đang lưu…';
        const statusEl = shadow.getElementById('qf-save-status');
        if (statusEl) { statusEl.className = 'qf-status'; statusEl.textContent = ''; }

        // Ghi nhớ Sticky Selection vào storage
        chrome.storage.local.set({
          qf_last_folder_id: targetFolderId,
          qf_last_set_id: targetSetId,
          qfTargetSetId: targetSetId,
        });

        // Đính kèm ví dụ và set_id được chọn
        const payload = Object.assign({}, data, {
          setId: targetSetId,
          example: exampleSentence || data.example || '',
        });

        chrome.runtime.sendMessage({ type: 'SAVE', payload }, (res) => {
          if (res && res.ok) {
            // Xoá cache sets để lần sau đọc lại số lượng thẻ mới
            cachedSetsData = null;
            if (res.duplicate) {
              if (statusEl) {
                statusEl.className = 'qf-status warn';
                statusEl.textContent = '⚠️ Từ này đã có trong bộ ' + (res.setTitle || '');
              }
              confirmBtn.disabled = false;
              confirmBtn.textContent = 'Đã có trong bộ';
            } else {
              if (statusEl) {
                statusEl.className = 'qf-status ok';
                statusEl.textContent = '✓ Đã lưu thành công vào bộ ' + (res.setTitle || '');
              }
              confirmBtn.textContent = '✓ Đã lưu';
              setTimeout(() => closePopup(), 1200);
            }
          } else if (res && res.needLogin) {
            if (statusEl) {
              statusEl.className = 'qf-status err';
              statusEl.textContent = 'Kết nối hết hạn — bấm icon extension để kết nối lại.';
            }
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'Thử lại';
          } else {
            if (statusEl) {
              statusEl.className = 'qf-status err';
              statusEl.textContent = (res && res.error) || 'Lỗi khi lưu thẻ.';
            }
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'Thử lại';
          }
        });
      });
    }
  }

  function wireButtons(data, sel) {
    if (!shadow) return;
    shadow.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'close') el.addEventListener('click', closePopup);

      // Phát âm từ đơn: ưu tiên mp3 từ điển -> Google TTS MP3 -> Web Speech API
      if (act === 'speak') el.addEventListener('click', () => {
        const termToSpeak = (data && (data.lemma || data.term)) || '';
        if (termToSpeak) {
          playAudio(termToSpeak, data.audioUrl, data.audioFallbackUrl, el);
        }
      });

      // Phát âm câu dài bằng audio endpoint hoặc Web Speech API
      if (act === 'speak-phrase') el.addEventListener('click', () => {
        const phraseToSpeak = (data && data.original) || '';
        if (phraseToSpeak) {
          playAudio(phraseToSpeak, data.audioUrl, null, el);
        }
      });

      // Bấm nút "+ Thêm vào bộ từ" -> bung Panel lưu chi tiết (Step 2)
      if (act === 'open-save') el.addEventListener('click', () => {
        openSavePanel(data, sel);
      });

      if (act === 'disable') el.addEventListener('change', () => {
        if (el.checked) {
          chrome.runtime.sendMessage({ type: 'DISABLE_SITE', host: location.host }, () => closePopup());
        }
      });
    });
  }
})();
