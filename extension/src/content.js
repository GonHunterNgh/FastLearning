/**
 * QuizFast Extension — content script (Bước 1: khung)
 * Bôi đen từ/câu -> bấm phím Ctrl -> popup tra cứu hiện ngay tại vị trí bôi đen.
 * Popup vẽ trong Shadow DOM để không bị CSS của trang đè, và không đè CSS trang.
 * Dữ liệu tra cứu lấy qua background service worker (chrome.runtime.sendMessage).
 */
(() => {
  'use strict';

  const HOST_ID = 'quizfast-ext-root';
  const MAX_WORD_LEN = 45;
  const MAX_PHRASE_LEN = 500;

  let lastSelection = null; // { text, rect, context }
  let hostEl = null;
  let shadow = null;

  // ---------- Bắt selection ----------
  function readSelection() {
    const ae = document.activeElement;
    // Bôi đen trong ô input/textarea: getSelection() không lấy được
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

    // Câu ngữ cảnh: mở rộng từ node chứa selection ra hai phía tới dấu kết câu
    let context = text;
    try {
      const nodeText = range.startContainer && range.startContainer.textContent ? range.startContainer.textContent : '';
      if (nodeText && nodeText.includes(text)) {
        const idx = nodeText.indexOf(text);
        let s = idx;
        while (s > 0 && !/[.!?\n]/.test(nodeText[s - 1])) s--;
        let e = idx + text.length;
        while (e < nodeText.length && !/[.!?\n]/.test(nodeText[e])) e++;
        context = nodeText.slice(s, Math.min(e + 1, nodeText.length)).trim().slice(0, 300) || text;
      }
    } catch (_) { /* giữ context = text */ }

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
      width: 340px; max-width: calc(100vw - 24px); padding: 14px 16px; box-sizing: border-box;
      font-size: 14px; line-height: 1.45;
    }
    .qf-head { display:flex; align-items:center; gap:8px; }
    .qf-term { font-size: 20px; font-weight: 700; flex:1; word-break: break-word; }
    .qf-speak { background:none;border:none;cursor:pointer;font-size:17px;padding:2px 4px; }
    .qf-close { background:none;border:none;cursor:pointer;color:#9aa3c7;font-size:15px;padding:2px 4px; }
    .qf-ipa { color:#9aa3c7; margin-top: 2px; font-size: 13px; }
    .qf-lemma { color:#ffb3ab; font-size: 12px; margin-top: 2px; }
    .qf-posrow { display:flex; align-items:center; gap:8px; margin-top: 8px; }
    .qf-pos { background:#2a3358; color:#cdd6ff; border-radius: 6px; padding: 1px 8px; font-size: 12px; }
    .qf-meaning { font-weight: 600; }
    .qf-def { color:#c6cdea; margin-top: 8px; font-size: 13px; }
    .qf-syn { color:#9aa3c7; margin-top: 6px; font-size: 13px; }
    .qf-orig { color:#c6cdea; font-size: 13px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .qf-trans { margin-top: 8px; font-size: 15px; }
    .qf-foot { display:flex; align-items:center; gap:8px; margin-top: 12px; }
    .qf-disable { display:flex; align-items:center; gap:5px; color:#9aa3c7; font-size:12px; flex:1; cursor:pointer; }
    .qf-save { background:#ff4757; color:#fff; border:none; border-radius: 9px; padding: 8px 12px;
      font-weight: 600; cursor: pointer; font-size: 13px; }
    .qf-save:disabled { opacity:.65; cursor: default; }
    .qf-loading, .qf-error { color:#c6cdea; padding: 6px 0; }
    .qf-error { color:#ffb3ab; }
  `;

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
    if (hostEl) hostEl.style.display = 'none';
  }

  function positionPopup(rect) {
    const margin = 8;
    const w = 340;
    let left = Math.min(Math.max(rect.left, margin), window.innerWidth - w - margin);
    hostEl.style.left = left + 'px';
    hostEl.style.top = '0px';
    hostEl.style.display = 'block';
    const h = hostEl.offsetHeight || 220;
    let top = rect.bottom + margin;
    if (top + h > window.innerHeight - margin) top = Math.max(margin, rect.top - h - margin);
    hostEl.style.top = top + 'px';
  }

  function render(html) {
    shadow.innerHTML = `<style>${CSS}</style><div class="qf-card">${html}</div>`;
  }

  function openPopup(sel, preset) {
    ensureHost();
    if (preset && preset.tooLong) {
      render(`<div class="qf-head"><div class="qf-term">Đoạn quá dài</div>
        <button class="qf-close" data-act="close">✕</button></div>
        <div class="qf-error">Hãy bôi đen tối đa ${MAX_PHRASE_LEN} ký tự mỗi lần nhé.</div>`);
      wireButtons(null);
      positionPopup(sel.rect);
      return;
    }
    render(`<div class="qf-loading">Đang tra…</div>`);
    positionPopup(sel.rect);
    chrome.runtime.sendMessage({ type: 'LOOKUP', text: sel.text, context: sel.context, href: location.href }, (res) => {
      if (chrome.runtime.lastError || !res) {
        render(`<div class="qf-error">Không tra được. Thử lại nhé.</div>`);
        wireButtons(null);
        positionPopup(sel.rect);
        return;
      }
      if (res.disabled) { closePopup(); return; }
      if (!res.ok) {
        render(`<div class="qf-head"><div class="qf-term">${escapeHtml(sel.text)}</div>
          <button class="qf-close" data-act="close">✕</button></div>
          <div class="qf-error">${escapeHtml(res.error || 'Không tìm thấy.')}</div>
          ${footerHtml(false)}`);
        wireButtons(res);
        positionPopup(sel.rect);
        return;
      }
      render(res.mode === 'word' ? wordHtml(res) : phraseHtml(res));
      wireButtons(res);
      positionPopup(sel.rect);
    });
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function footerHtml(showSave = true) {
    return `<div class="qf-foot">
      <label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label>
      ${showSave ? `<button class="qf-save" data-act="save">+ Thêm vào QuizFast</button>` : ''}
    </div>`;
  }

  function wordHtml(d) {
    const syn = (d.synonyms && d.synonyms.length)
      ? `<div class="qf-syn">≈ ${d.synonyms.map(escapeHtml).join(' · ')}</div>` : '';
    const lemma = d.lemma && d.lemma.toLowerCase() !== (d.term || '').toLowerCase()
      ? `<div class="qf-lemma">Từ gốc: ${escapeHtml(d.lemma)}</div>` : '';
    return `<div class="qf-head"><div class="qf-term">${escapeHtml(d.term)}</div>
        <button class="qf-speak" data-act="speak" title="Nghe phát âm">🔊</button>
        <button class="qf-close" data-act="close">✕</button></div>
      ${d.ipa ? `<div class="qf-ipa">${escapeHtml(d.ipa)}</div>` : ''}
      ${lemma}
      <div class="qf-posrow">${d.posLabel ? `<span class="qf-pos">${escapeHtml(d.posLabel)}</span>` : ''}
        <span class="qf-meaning">${escapeHtml(d.meaningVi || '')}</span></div>
      ${d.definitionEn ? `<div class="qf-def">${escapeHtml(d.definitionEn)}</div>` : ''}
      ${syn}
      ${footerHtml(true)}`;
  }

  function phraseHtml(d) {
    return `<div class="qf-head"><div class="qf-term" style="font-size:15px">Bản dịch</div>
        <button class="qf-close" data-act="close">✕</button></div>
      <div class="qf-orig">${escapeHtml(d.original || '')}</div>
      <div class="qf-trans">${escapeHtml(d.translation || '')}</div>
      ${footerHtml(false)}`;
  }

  function wireButtons(data) {
    if (!shadow) return;
    shadow.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'close') el.addEventListener('click', closePopup);
      if (act === 'speak') el.addEventListener('click', () => {
        if (data && data.audioUrl) { new Audio(data.audioUrl).play().catch(() => speakFallback(data.term)); }
        else if (data) speakFallback(data.term);
      });
      if (act === 'save') el.addEventListener('click', () => {
        el.disabled = true;
        el.textContent = 'Đang lưu…';
        chrome.runtime.sendMessage({ type: 'SAVE', payload: data }, (res) => {
          if (res && res.ok) { el.textContent = res.duplicate ? ('Đã có trong bộ ' + (res.setTitle || '')) : ('✓ Đã lưu vào bộ ' + (res.setTitle || '')); }
          else if (res && res.needLogin) { el.disabled = false; el.textContent = 'Cần kết nối — mở Tuỳ chọn extension'; el.title = 'Mở Tuỳ chọn extension để kết nối tài khoản QuizFast bằng mã kết nối'; }
          else { el.disabled = false; el.textContent = (res && res.error) ? res.error : '+ Thêm vào QuizFast'; }
        });
      });
      if (act === 'disable') el.addEventListener('change', () => {
        if (el.checked) {
          chrome.runtime.sendMessage({ type: 'DISABLE_SITE', host: location.host }, () => closePopup());
        }
      });
    });
  }

  function speakFallback(text) {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      speechSynthesis.speak(u);
    } catch (_) { /* bỏ qua */ }
  }
})();
