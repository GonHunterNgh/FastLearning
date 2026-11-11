// Trang tuỳ chọn: KẾT NỐI tài khoản bằng 1 mã duy nhất (không đăng nhập,
// không mật khẩu) + quản lý danh sách trang đã tắt.
const $ = (id) => document.getElementById(id);

async function refreshConn() {
  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  const connected = !!(st && st.loggedIn);
  $('pair-card').hidden = connected;
  $('account-card').hidden = !connected;
  if (connected) $('qf-username').textContent = st.username || '';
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

// ---------- Mã kết nối ----------
let pairTimer = null;
let pairCountTimer = null;

function pairStopTimers() {
  if (pairTimer) { clearInterval(pairTimer); pairTimer = null; }
  if (pairCountTimer) { clearInterval(pairCountTimer); pairCountTimer = null; }
}

let currentPairCode = '';

function pairShowPending(code, expiresAt) {
  currentPairCode = code;
  $('qf-pair-link').href = 'https://quizfast.nntz.tech/extension/pair/?code=' + encodeURIComponent(code);
  $('pair-idle').hidden = true;
  $('pair-pending').hidden = false;
  $('qf-pair-code').textContent = code.length === 8 ? code.slice(0, 4) + '-' + code.slice(4) : code;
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
    refreshConn();
  } else if (res.status === 'expired') {
    pairShowIdle('Mã đã hết hạn. Tạo mã mới nhé.', true);
  } else if (res.status === 'none') {
    pairShowIdle('', false);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  refreshConn();
  refreshHosts();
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
      pairShowPending(res.code, (st2 && st2.expiresAt) || (Date.now() + (res.expiresIn || 60) * 1000));
    } else {
      msg.className = 'msg err';
      msg.textContent = (res && res.error) || 'Chưa tạo được mã.';
    }
  });
  $('qf-pair-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(currentPairCode);
      $('qf-pair-status').textContent = 'Đã copy mã — dán vào trang kết nối nếu cần.';
    } catch (_) {
      $('qf-pair-status').textContent = 'Không copy tự động được — mã của bạn: ' + currentPairCode;
    }
  });
  $('qf-pair-cancel').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'PAIR_CANCEL' });
    pairShowIdle('', false);
  });
  $('qf-logout').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    pairShowIdle('', false);
    refreshConn();
  });
});
