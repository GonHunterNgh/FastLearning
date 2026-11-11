// Popup khi bấm icon extension: trạng thái kết nối + nút mở trang tuỳ chọn.
document.addEventListener('DOMContentLoaded', async () => {
  const el = document.getElementById('qf-status');
  const btn = document.getElementById('qf-options');
  if (btn) btn.addEventListener('click', () => chrome.runtime.openOptionsPage());
  try {
    const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
    if (el) {
      el.textContent = st && st.loggedIn
        ? 'Đã kết nối: ' + (st.username || '') + ' — từ sẽ lưu vào bộ “Từ vựng từ web”.'
        : 'Chưa kết nối — bấm nút dưới để kết nối tài khoản rồi mới lưu được từ.';
    }
  } catch (_) {
    if (el) el.textContent = 'Chưa kiểm tra được trạng thái kết nối.';
  }
});
