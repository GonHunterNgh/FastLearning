// QuizFast Extension — Trang tuỳ chọn
const $ = (id) => document.getElementById(id);
const UI = globalThis.QuizFastUI || { applyTheme: () => 'light' };

async function refreshConn() {
  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  const connected = !!(st && st.loggedIn);
  $('connect-card').hidden = connected;
  $('account-card').hidden = !connected;
  if (connected) $('qf-username').textContent = st.username || '';
}

async function refreshHosts() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_DISABLED_HOSTS' });
  const hosts = (res && res.hosts) || [];
  const ul = $('qf-hosts');
  ul.innerHTML = '';
  $('qf-hosts-empty').hidden = hosts.length > 0;
  for (const h of hosts) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = h;
    const btn = document.createElement('button');
    btn.className = 'qf-btn qf-btn--ghost qf-btn--sm';
    btn.textContent = 'Bật lại';
    btn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'ENABLE_SITE', host: h });
      refreshHosts();
    });
    li.appendChild(span);
    li.appendChild(btn);
    ul.appendChild(li);
  }
}

function renderThemeButtons(pref) {
  const btns = [...document.querySelectorAll('[data-theme-pref]')];
  let matched = false;
  btns.forEach((btn) => {
    const active = btn.getAttribute('data-theme-pref') === pref;
    if (active) matched = true;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.setAttribute('tabindex', active ? '0' : '-1');
  });
  if (!matched && btns[0]) btns[0].setAttribute('tabindex', '0');
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const ver = chrome.runtime?.getManifest?.()?.version;
    if (ver && $('opt-ver')) $('opt-ver').textContent = `v${ver}`;
  } catch (_) {}

  let themePref = 'light';
  try {
    const st = await chrome.storage.local.get('qfTheme');
    if (st && st.qfTheme) themePref = st.qfTheme;
  } catch (_) {}
  UI.applyTheme(document.documentElement, themePref);
  renderThemeButtons(themePref);

  const themeBtns = [...document.querySelectorAll('[data-theme-pref]')];
  const selectTheme = async (next) => {
    UI.applyTheme(document.documentElement, next);
    renderThemeButtons(next);
    try { await chrome.storage.local.set({ qfTheme: next }); } catch (_) {}
  };
  themeBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => selectTheme(btn.getAttribute('data-theme-pref') || 'light'));
    btn.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const delta = (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 1;
      const nextBtn = themeBtns[(idx + delta + themeBtns.length) % themeBtns.length];
      if (!nextBtn) return;
      nextBtn.focus();
      selectTheme(nextBtn.getAttribute('data-theme-pref') || 'light');
    });
  });

  refreshConn();
  refreshHosts();

  $('btn-connect').addEventListener('click', async () => {
    const btn = $('btn-connect');
    btn.disabled = true;
    $('connect-msg').className = 'msg';
    $('connect-msg').textContent = 'Đang tự động phát hiện tài khoản QuizFast…';
    const res = await chrome.runtime.sendMessage({ type: 'AUTO_CONNECT' });
    btn.disabled = false;
    if (res && res.ok) {
      $('connect-msg').className = 'msg ok';
      $('connect-msg').textContent = 'Kết nối thành công!';
      setTimeout(refreshConn, 350);
    } else {
      $('connect-msg').className = 'msg err';
      $('connect-msg').textContent = (res && res.error) || 'Chưa tìm thấy phiên đăng nhập. Vui lòng mở quizfast.nntz.tech và đăng nhập trước nhé.';
    }
  });

  $('qf-logout').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    refreshConn();
  });
});
