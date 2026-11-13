// Popup: 1 nút kết nối + chọn bộ từ đích (v1.3.0). Không hiện mã ở đâu cả —
// mã chỉ chạy ngầm qua link mở trang kết nối.
const $ = (id) => document.getElementById(id);
const PAIR_PAGE = 'https://quizfast.nntz.tech/extension/pair/';
let pairTimer = null;
let currentCode = '';
let lastSets = [];

function stopPoll() { if (pairTimer) { clearInterval(pairTimer); pairTimer = null; } }
function startPoll() { stopPoll(); pairTimer = setInterval(pairPollOnce, 3000); }
function setPending(on) { $('pair-idle').hidden = on; $('pair-pending').hidden = !on; }
function openPairTab() { if (currentCode) chrome.tabs.create({ url: PAIR_PAGE + '?code=' + encodeURIComponent(currentCode) }); }

async function pairPollOnce() {
  const res = await chrome.runtime.sendMessage({ type: 'PAIR_POLL' });
  if (!res) return;
  if (res.status === 'ok') {
    stopPoll();
    const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
    enterMain(st && st.username);
  } else if (res.status === 'expired' || res.status === 'none') {
    stopPoll();
    setPending(false);
    $('connect-msg').textContent = 'Phiên kết nối đã hết hạn — bấm nút để tạo phiên mới.';
  }
}

function enterMain(username) {
  $('view-connect').hidden = true;
  $('view-main').hidden = false;
  if (username) $('who').textContent = username;
  loadSets();
}

function optFor(s) {
  const o = document.createElement('option');
  o.value = s.id;
  o.textContent = s.title + ' (' + s.cards + ' thẻ)';
  return o;
}

async function loadSets() {
  const res = await chrome.runtime.sendMessage({ type: 'SETS_LIST' });
  const sel = $('set-select');
  sel.innerHTML = '';
  if (!res || !res.ok || !Array.isArray(res.sets)) {
    $('set-msg').className = 'msg err';
    $('set-msg').textContent = (res && res.error) || 'Chưa tải được danh sách bộ từ.';
    return;
  }
  lastSets = res.sets;
  const grouped = new Set();
  (res.folders || []).forEach((f) => {
    const mine = res.sets.filter((s) => (s.folderIds || []).includes(f.id));
    if (!mine.length) return;
    const g = document.createElement('optgroup');
    g.label = '📁 ' + f.name;
    mine.forEach((s) => { g.appendChild(optFor(s)); grouped.add(s.id); });
    sel.appendChild(g);
  });
  const rest = res.sets.filter((s) => !grouped.has(s.id));
  if (rest.length) {
    const g = document.createElement('optgroup');
    g.label = 'Chưa thư mục';
    rest.forEach((s) => g.appendChild(optFor(s)));
    sel.appendChild(g);
  }
  const fs = $('new-set-folder');
  fs.innerHTML = '';
  const o0 = document.createElement('option');
  o0.value = '';
  o0.textContent = 'Không thư mục';
  fs.appendChild(o0);
  (res.folders || []).forEach((f) => {
    const o = document.createElement('option');
    o.value = f.id;
    o.textContent = f.name;
    fs.appendChild(o);
  });
  const tgt = await chrome.runtime.sendMessage({ type: 'TARGET_GET' });
  let chosen = '';
  if (tgt && tgt.setId && res.sets.some((s) => s.id === tgt.setId)) chosen = tgt.setId;
  else {
    const d = res.sets.find((s) => s.title === 'Từ vựng từ web') || res.sets[0];
    chosen = d ? d.id : '';
  }
  if (chosen) {
    sel.value = chosen;
    const s = res.sets.find((x) => x.id === chosen);
    await chrome.runtime.sendMessage({ type: 'SET_TARGET', setId: chosen, setTitle: s ? s.title : '' });
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  $('btn-connect').addEventListener('click', async () => {
    const btn = $('btn-connect');
    btn.disabled = true;
    $('connect-msg').textContent = 'Đang tạo phiên kết nối…';
    const res = await chrome.runtime.sendMessage({ type: 'PAIR_START' });
    btn.disabled = false;
    if (res && res.ok && res.code) {
      currentCode = res.code;
      $('connect-msg').textContent = '';
      setPending(true);
      openPairTab();
      startPoll();
    } else {
      $('connect-msg').textContent = (res && res.error) || 'Chưa tạo được phiên kết nối.';
    }
  });
  $('btn-reopen').addEventListener('click', openPairTab);
  $('btn-cancel').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'PAIR_CANCEL' });
    stopPoll();
    setPending(false);
  });
  $('set-select').addEventListener('change', async () => {
    const s = lastSets.find((x) => x.id === $('set-select').value);
    await chrome.runtime.sendMessage({ type: 'SET_TARGET', setId: $('set-select').value, setTitle: s ? s.title : '' });
    $('set-msg').className = 'msg ok';
    $('set-msg').textContent = 'Từ mới sẽ lưu vào bộ "' + (s ? s.title : '') + '".';
  });
  $('btn-new-set').addEventListener('click', () => { $('new-set-form').hidden = !$('new-set-form').hidden; });
  $('btn-create-set').addEventListener('click', async () => {
    const title = $('new-set-title').value.trim();
    if (!title) { $('set-msg').className = 'msg err'; $('set-msg').textContent = 'Nhập tên bộ mới đã.'; return; }
    const res = await chrome.runtime.sendMessage({ type: 'SET_CREATE', title, folderId: $('new-set-folder').value || null });
    if (res && res.ok && res.set) {
      $('new-set-title').value = '';
      $('new-set-form').hidden = true;
      $('set-msg').className = 'msg ok';
      $('set-msg').textContent = 'Đã tạo bộ "' + res.set.title + '" và chọn làm bộ đích.';
      await loadSets();
      $('set-select').value = res.set.id;
      await chrome.runtime.sendMessage({ type: 'SET_TARGET', setId: res.set.id, setTitle: res.set.title });
    } else {
      $('set-msg').className = 'msg err';
      $('set-msg').textContent = (res && res.error) || 'Chưa tạo được bộ.';
    }
  });
  async function renderDisabledSites() {
    const res = await chrome.runtime.sendMessage({ type: 'GET_DISABLED_HOSTS' });
    const ul = $('disabled-sites-list');
    const empty = $('disabled-sites-empty');
    if (!ul) return;
    ul.innerHTML = '';
    const hosts = (res && res.ok && Array.isArray(res.hosts)) ? res.hosts : [];
    if (!hosts.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    hosts.forEach((h) => {
      const li = document.createElement('li');
      li.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin:3px 0;';
      const sp = document.createElement('span');
      sp.textContent = h;
      const btn = document.createElement('button');
      btn.textContent = 'Bật lại';
      btn.className = 'ghost';
      btn.style.cssText = 'padding:2px 8px;font-size:11px;';
      btn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'ENABLE_SITE', host: h });
        renderDisabledSites();
      });
      li.appendChild(sp);
      li.appendChild(btn);
      ul.appendChild(li);
    });
  }

  $('btn-toggle-sites').addEventListener('click', () => {
    const box = $('disabled-sites-box');
    box.hidden = !box.hidden;
    if (!box.hidden) renderDisabledSites();
  });

  $('btn-disconnect').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    location.reload();
  });

  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  if (st && st.loggedIn) { enterMain(st.username); return; }
  const ps = await chrome.runtime.sendMessage({ type: 'PAIR_STATE' });
  if (ps && ps.code && ps.expiresAt > Date.now()) {
    currentCode = ps.code;
    setPending(true);
    startPoll();
    pairPollOnce();
  }
});
