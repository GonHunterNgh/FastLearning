// Popup khi bấm icon extension: trạng thái đăng nhập + nút mở trang tuỳ chọn.
document.addEventListener('DOMContentLoaded', async () => {
  const el = document.getElementById('qf-status');
  const btn = document.getElementById('qf-options');
  if (btn) btn.addEventListener('click', () => chrome.runtime.openOptionsPage());
  try {
    const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
    if (el) {
      el.textContent = st && st.loggedIn
        ? 'Đã đăng nhập: ' + (st.username || '') + ' — từ sẽ lưu vào bộ “Từ vựng từ web”.'
        : 'Chưa đăng nhập — bấm nút dưới để đăng nhập rồi mới lưu được từ.';
    }
  } catch (_) {
    if (el) el.textContent = 'Chưa kiểm tra được trạng thái đăng nhập.';
  }
});
