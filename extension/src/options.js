// QuizFast Extension — Trang tuỳ chọn (v1.6.2)
const $ = (id) => document.getElementById(id);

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
  $('qf-hosts-empty').style.display = hosts.length ? 'none' : '';
  for (const h of hosts) {
    const li = document.createElement('li');
    li.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin:4px 0;';
    const span = document.createElement('span');
    span.textContent = h;
    const btn = document.createElement('button');
    btn.className = 'ghost';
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

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const manifestVer = chrome.runtime?.getManifest?.()?.version;
    if (manifestVer && $('ext-ver')) $('ext-ver').textContent = 'v' + manifestVer;
  } catch (_) {}
  refreshConn();
  refreshHosts();

  $('btn-connect').addEventListener('click', async () => {
    const btn = $('btn-connect');
    btn.disabled = true;
    $('connect-msg').className = 'msg';
    $('connect-msg').textContent = 'Đang kết nối tài khoản QuizFast…';
    const res = await chrome.runtime.sendMessage({ type: 'AUTO_CONNECT' });
    btn.disabled = false;
    if (res && res.ok) {
      $('connect-msg').className = 'msg ok';
      $('connect-msg').textContent = 'Kết nối thành công!';
      setTimeout(refreshConn, 400);
    } else {
      $('connect-msg').className = 'msg err';
      $('connect-msg').textContent = (res && res.error) || 'Chưa tìm thấy tài khoản đang đăng nhập. Vui lòng mở quizfast.nntz.tech và đăng nhập trước nhé.';
    }
  });

  $('qf-logout').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    refreshConn();
  });
});
