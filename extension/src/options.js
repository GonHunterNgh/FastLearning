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
