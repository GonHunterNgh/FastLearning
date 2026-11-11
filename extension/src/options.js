// Trang tuỳ chọn: đăng nhập QuizFast (JWT giữ ở chrome.storage.local qua background)
// + quản lý danh sách trang đã tắt.
const $ = (id) => document.getElementById(id);

async function refreshAuth() {
  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  const loggedIn = !!(st && st.loggedIn);
  $('login-card').hidden = loggedIn;
  $('account-card').hidden = !loggedIn;
  if (loggedIn) $('qf-username').textContent = st.username || '';
}

async function refreshHosts() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_DISABLED_HOSTS' });
  const hosts = (res && res.hosts) || [];
  const ul = $('qf-hosts');
  ul.innerHTML = '';
  $('qf-hosts-empty').style.display = hosts.length ? 'none' : '';
  for (const h of hosts) {
    const li = document.createElement('li');
    li.textContent = h;
    const btn = document.createElement('button');
    btn.className = 'ghost';
    btn.textContent = 'Bật lại';
    btn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'ENABLE_SITE', host: h });
      refreshHosts();
    });
    li.appendChild(btn);
    ul.appendChild(li);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  refreshAuth();
  refreshHosts();
  $('qf-login').addEventListener('click', async () => {
    const btn = $('qf-login');
    const msg = $('qf-msg');
    const username = $('qf-user').value.trim();
    const password = $('qf-pass').value;
    if (!username || !password) {
      msg.className = 'msg err';
      msg.textContent = 'Nhập đủ tên đăng nhập và mật khẩu nhé.';
      return;
    }
    btn.disabled = true;
    msg.className = 'msg';
    msg.textContent = 'Đang đăng nhập…';
    const res = await chrome.runtime.sendMessage({ type: 'LOGIN', username, password });
    btn.disabled = false;
    if (res && res.ok) {
      msg.className = 'msg ok';
      msg.textContent = 'Đăng nhập thành công!';
      $('qf-pass').value = '';
      refreshAuth();
    } else {
      msg.className = 'msg err';
      msg.textContent = (res && res.error) || 'Đăng nhập chưa được.';
    }
  });
  $('qf-logout').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    refreshAuth();
  });
});

// ---------- Ghep doi bang ma (v1.1) ----------
let pairTimer = null;
let pairCountTimer = null;

function pairShowPending(code, expiresAt) {
  $('pair-idle').hidden = true;
  $('pair-pending').hidden = false;
  $('qf-pair-code').textContent = code;
  const tick = () => {
    const left = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    const mm = String(Math.floor(left / 60)).padStart(2, '0');
    const ss = String(left % 60).padStart(2, '0');
    $('qf-pair-count').textContent = mm + ':' + ss;
    if (left <= 0) pairStopTimers();
  };
  tick();
  pairCountTimer = setInterval(tick, 1000);
  pairTimer = setInterval(pairPollOnce, 3000);
}

function pairStopTimers() {
  if (pairTimer) { clearInterval(pairTimer); pairTimer = null; }
  if (pairCountTimer) { clearInterval(pairCountTimer); pairCountTimer = null; }
}

function pairShowIdle(msgText, isErr) {
  pairStopTimers();
  $('pair-idle').hidden = false;
  $('pair-pending').hidden = true;
  const msg = $('qf-pair-msg');
  msg.className = 'msg ' + (isErr ? 'err' : 'ok');
  msg.textContent = msgText || '';
}

async function pairPollOnce() {
  const res = await chrome.runtime.sendMessage({ type: 'PAIR_POLL' });
  if (!res) return;
  if (res.status === 'ok') {
    pairStopTimers();
    pairShowIdle('');
    $('pair-card').hidden = true;
    refreshAuth();
  } else if (res.status === 'expired') {
    pairShowIdle('Mã đã hết hạn. Tạo mã mới nhé.', true);
  } else if (res.status === 'none') {
    pairShowIdle('', false);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const st = await chrome.runtime.sendMessage({ type: 'PAIR_STATE' });
  if (st && st.code && st.expiresAt > Date.now()) {
    pairShowPending(st.code, st.expiresAt);
  }
  $('qf-pair-start').addEventListener('click', async () => {
    const btn = $('qf-pair-start');
    const msg = $('qf-pair-msg');
    btn.disabled = true;
    msg.className = 'msg';
    msg.textContent = 'Đang tạo mã…';
    const res = await chrome.runtime.sendMessage({ type: 'PAIR_START' });
    btn.disabled = false;
    if (res && res.ok && res.code) {
      msg.textContent = '';
      const st2 = await chrome.runtime.sendMessage({ type: 'PAIR_STATE' });
      pairShowPending(res.code, (st2 && st2.expiresAt) || (Date.now() + (res.expiresIn || 600) * 1000));
    } else {
      msg.className = 'msg err';
      msg.textContent = (res && res.error) || 'Chưa tạo được mã.';
    }
  });
  $('qf-pair-cancel').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'PAIR_CANCEL' });
    pairShowIdle('', false);
  });
});

// An ca card ghep doi + card mat khau khi da dang nhap; hien lai khi dang xuat.
const _refreshAuthOrig = refreshAuth;
refreshAuth = async function () {
  await _refreshAuthOrig();
  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  const loggedIn = !!(st && st.loggedIn);
  $('pair-card').hidden = loggedIn;
};
