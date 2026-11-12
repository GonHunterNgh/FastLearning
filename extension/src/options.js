// Trang tuỳ chọn: kết nối 1 nút (không hiện mã) + trang đã tắt (v1.3.0).
const $ = (id) => document.getElementById(id);
const PAIR_PAGE = 'https://quizfast.nntz.tech/extension/pair/';
let pairTimer = null;
let currentCode = '';

function stopPoll() { if (pairTimer) { clearInterval(pairTimer); pairTimer = null; } }
function startPoll() { stopPoll(); pairTimer = setInterval(pairPollOnce, 3000); }
function setPending(on) { $('pair-idle').hidden = on; $('pair-pending').hidden = !on; }
function openPairTab() { if (currentCode) chrome.tabs.create({ url: PAIR_PAGE + '?code=' + encodeURIComponent(currentCode) }); }

async function refreshConn() {
  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  const connected = !!(st && st.loggedIn);
  $('connect-card').hidden = connected;
  $('account-card').hidden = !connected;
  if (connected) $('qf-username').textContent = st.username || '';
}

async function pairPollOnce() {
  const res = await chrome.runtime.sendMessage({ type: 'PAIR_POLL' });
  if (!res) return;
  if (res.status === 'ok') { stopPoll(); refreshConn(); }
  else if (res.status === 'expired' || res.status === 'none') {
    stopPoll();
    setPending(false);
    $('connect-msg').textContent = 'Phiên kết nối đã hết hạn — bấm nút để tạo phiên mới.';
  }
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

document.addEventListener('DOMContentLoaded', async () => {
  refreshConn();
  refreshHosts();
  const st = await chrome.runtime.sendMessage({ type: 'PAIR_STATE' });
  if (st && st.code && st.expiresAt > Date.now()) {
    currentCode = st.code;
    setPending(true);
    startPoll();
    pairPollOnce();
  }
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
  $('qf-logout').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    refreshConn();
  });
});
