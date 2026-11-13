/**
 * QuizFast Extension — content script (v1.4.0)
 * Bôi đen từ/câu -> bấm phím Ctrl -> popup tra cứu hiện ngay tại vị trí bôi đen.
 * Popup vẽ trong Shadow DOM để không bị CSS của trang đè, và không đè CSS trang.
 * Luồng v1.4:
 * 1. Quick Peek: Xem nhanh Từ + 🔊 + IPA + Nghĩa Việt + Nút "+ Thêm vào bộ từ" (Ẩn câu ví dụ cho gọn).
 * 2. Save View: Bấm "+ Thêm vào bộ từ" mới bung câu ví dụ trên web + chọn Thư mục & Bộ từ (nhớ sticky lựa chọn).
 * 3. Audio: Ưu tiên US mp3 -> fallback Web Speech API. Hỗ trợ đọc cả câu dài bằng Web Speech API. Cancel voice khi đóng.
 */
(() => {
  'use strict';

  const HOST_ID = 'quizfast-ext-root';
  const MAX_WORD_LEN = 45;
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
    // Bôi đen trong ô input/textarea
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

    // Câu ngữ cảnh: mở rộng từ node chứa selection ra hai phía tới dấu kết câu.
    // Nếu textNode quá ngắn (< 30 ký tự, ví dụ từ nằm riêng trong thẻ <em>, <span>, <a>), tìm lên block cha gần nhất.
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
      width: 330px; max-width: calc(100vw - 24px); padding: 14px 16px; box-sizing: border-box;
      font-size: 13.5px; line-height: 1.45;
    }
    .qf-head { display:flex; align-items:center; gap:8px; }
    .qf-term { font-size: 19px; font-weight: 700; flex:1; word-break: break-word; }
    .qf-speak { background:none;border:none;cursor:pointer;font-size:16px;padding:2px 4px;color:#cdd6ff; }
    .qf-speak:hover { transform: scale(1.15); }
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
      if (currentSeq !== lookupSeq) return; // Bỏ qua nếu có lượt tra mới hơn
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
        <button class="qf-speak" data-act="speak" title="Nghe phát âm chuẩn Mỹ">🔊</button>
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

  // Tra câu dài: Bản dịch + Nút 🔊 đọc câu bằng Web Speech API
  function phraseHtml(d) {
    return `<div class="qf-head">
        <div class="qf-term" style="font-size:15px">Bản dịch</div>
        <button class="qf-speak" data-act="speak-phrase" title="Nghe đọc cả câu">🔊</button>
        <button class="qf-close" data-act="close">✕</button>
      </div>
      <div class="qf-orig">${escapeHtml(d.original || '')}</div>
      <div class="qf-trans">${escapeHtml(d.translation || '')}</div>
      <div class="qf-foot">
        <label class="qf-disable"><input type="checkbox" data-act="disable"> Tắt trên trang này</label>
      </div>`;
  }

  // Lấy dữ liệu thư mục & bộ từ (có cache để mở tức thì)
  async function fetchSets() {
    if (cachedSetsData) return cachedSetsData;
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

  // Bước 2: Bung form lưu chi tiết (Hiện câu ví dụ trên web + Dropdown chọn Folder & Set)
  async function openSavePanel(data, sel) {
    const container = shadow.getElementById('qf-save-container');
    const footBar = shadow.getElementById('qf-foot-bar');
    if (!container) return;
    if (footBar) footBar.style.display = 'none';

    container.innerHTML = `<div class="qf-save-panel">
      <div class="qf-loading">Đang tải danh sách bộ từ…</div>
    </div>`;
    positionPopup(sel.rect);

    const setsData = await fetchSets();
    if (!setsData) {
      container.innerHTML = `<div class="qf-save-panel">
        <div class="qf-error">Cần kết nối tài khoản QuizFast để lưu từ.</div>
        <div class="qf-btn-row">
          <button class="qf-btn-cancel" data-act="cancel-save">Đóng</button>
        </div>
      </div>`;
      wireSaveButtons(data, sel);
      positionPopup(sel.rect);
      return;
    }

    const { folders = [], sets = [] } = setsData;
    const sticky = await getStickySelection();

    // Xác định folder & set mặc định (sticky)
    let selectedFolderId = sticky.qf_last_folder_id || '';
    let selectedSetId = sticky.qf_last_set_id || '';

    // Kiểm tra xem folder & set có thực sự tồn tại trong danh sách không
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
      // Lọc danh sách sets theo folder đang chọn
      let filteredSets = sets;
      if (selectedFolderId) {
        filteredSets = sets.filter((s) => (s.folderIds || []).includes(selectedFolderId));
      }
      if (!filteredSets.some((s) => s.id === selectedSetId) && filteredSets.length > 0) {
        selectedSetId = filteredSets[0].id;
      }

      container.innerHTML = `<div class="qf-save-panel">
        ${exampleSentence ? `
          <span class="qf-label">Câu ví dụ:</span>
          <div class="qf-ex-box">"${escapeHtml(exampleSentence)}"</div>
        ` : ''}

        <span class="qf-label">Thư mục:</span>
        <select class="qf-select" id="qf-folder-select">
          <option value="" ${!selectedFolderId ? 'selected' : ''}>[Tất cả / Chưa có thư mục]</option>
          ${folders.map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === selectedFolderId ? 'selected' : ''}>📁 ${escapeHtml(f.name)}</option>`).join('')}
        </select>

        <span class="qf-label">Bộ từ vựng:</span>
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

      // Phát âm từ đơn: ưu tiên mp3 -> fallback Web Speech API
      if (act === 'speak') el.addEventListener('click', () => {
        stopAudio();
        const termToSpeak = (data && (data.lemma || data.term)) || '';
        if (data && data.audioUrl) {
          activeAudio = new Audio(data.audioUrl);
          activeAudio.play().catch(() => speakFallback(termToSpeak));
        } else if (termToSpeak) {
          speakFallback(termToSpeak);
        }
      });

      // Phát âm câu dài bằng Web Speech API
      if (act === 'speak-phrase') el.addEventListener('click', () => {
        stopAudio();
        const phraseToSpeak = (data && data.original) || '';
        if (phraseToSpeak) speakFallback(phraseToSpeak);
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

  // Web Speech API: Chuẩn giọng Mỹ (en-US)
  function speakFallback(text) {
    try {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.95; // Tốc độ tự nhiên, rõ chữ
      window.speechSynthesis.speak(u);
    } catch (_) { /* bỏ qua */ }
  }
})();
