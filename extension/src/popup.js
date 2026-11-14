// QuizFast Extension — Popup (v1.5.0)
// Thao tác trọn vẹn trong ô nhỏ: Kết nối 1 chạm tự động phát hiện, Tra từ nhanh, Nghe phát âm đa tầng, Quản lý bộ từ.
const $ = (id) => document.getElementById(id);
let lastSets = [];
let activeAudio = null;
let currentLookupResult = null;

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

function getGoogleTtsUrl(text, lang = 'en') {
  return `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(lang)}&client=tw-ob&q=${encodeURIComponent(text.slice(0, 200))}`;
}

// Phát âm đa tầng: Primary MP3 -> Google Human TTS MP3 -> Web Speech API
function playAudio(text, primaryUrl, fallbackUrl) {
  stopAudio();
  let fellBack = false;
  let spoke = false;
  const tryWebSpeech = () => {
    if (spoke) return;
    spoke = true;
    try {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.92;
      const voices = window.speechSynthesis.getVoices();
      const usVoice = voices.find((v) => v.lang.startsWith('en') && (v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha') || v.name.includes('Alex')));
      if (usVoice) u.voice = usVoice;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  };
  const playFallback = () => {
    if (fellBack) return;
    fellBack = true;
    if (fallbackUrl && fallbackUrl !== primaryUrl) {
      try {
        activeAudio = new Audio(fallbackUrl);
        activeAudio.onerror = tryWebSpeech;
        activeAudio.play().catch(tryWebSpeech);
      } catch (_) {
        tryWebSpeech();
      }
    } else {
      tryWebSpeech();
    }
  };

  if (primaryUrl) {
    try {
      activeAudio = new Audio(primaryUrl);
      activeAudio.onerror = playFallback;
      activeAudio.play().catch(playFallback);
    } catch (_) {
      playFallback();
    }
  } else if (fallbackUrl) {
    try {
      activeAudio = new Audio(fallbackUrl);
      activeAudio.onerror = tryWebSpeech;
      activeAudio.play().catch(tryWebSpeech);
    } catch (_) {
      tryWebSpeech();
    }
  } else {
    tryWebSpeech();
  }
}

function enterMain(username) {
  $('view-connect').hidden = true;
  $('view-main').hidden = false;
  if (username) $('who').textContent = username;
  loadSets();
  // Focus ô tra từ để tra cứu thuận tiện ngay
  setTimeout(() => {
    const inp = $('quick-input');
    if (inp) inp.focus();
  }, 100);
}

function optFor(s) {
  const o = document.createElement('option');
  o.value = s.id;
  o.textContent = s.title + ' (' + (s.cards || 0) + ' thẻ)';
  return o;
}

function showConnectExpired(message) {
  $('view-main').hidden = true;
  $('view-connect').hidden = false;
  $('connect-msg').className = 'msg err';
  $('connect-msg').textContent = message || 'Kết nối đã hết hạn. Hãy kết nối lại nhé.';
}

async function loadSets() {
  const res = await chrome.runtime.sendMessage({ type: 'SETS_LIST' });
  if (res && res.needLogin) {
    showConnectExpired(res.error);
    return;
  }
  const sel = $('set-select');
  sel.innerHTML = '';
  if (!res || !res.ok || !Array.isArray(res.sets)) {
    $('set-msg').className = 'msg err';
    $('set-msg').textContent = (res && res.error) || 'Chưa tải được danh sách bộ từ.';
    return;
  }

  // Tự động bù tạo bộ mặc định nếu danh sách trống (chống bug không thấy bộ từ)
  if (res.sets.length === 0) {
    const created = await chrome.runtime.sendMessage({
      type: 'SET_CREATE',
      title: 'Từ vựng từ web',
      folderId: null,
    });
    if (created && created.ok && created.set) {
      res.sets = [created.set];
    }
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
    g.label = 'Bộ từ vựng';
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
  if (tgt && tgt.setId && res.sets.some((s) => s.id === tgt.setId)) {
    chosen = tgt.setId;
  } else {
    const d = res.sets.find((s) => s.title === 'Từ vựng từ web') || res.sets[0];
    chosen = d ? d.id : '';
  }
  if (chosen) {
    sel.value = chosen;
    const s = res.sets.find((x) => x.id === chosen);
    await chrome.runtime.sendMessage({ type: 'SET_TARGET', setId: chosen, setTitle: s ? s.title : '' });
  }
}

async function doQuickLookup() {
  const q = $('quick-input').value.trim();
  if (!q) return;
  $('quick-error-msg').textContent = '';
  $('quick-result').hidden = true;
  $('btn-quick-lookup').disabled = true;
  $('btn-quick-lookup').textContent = '...';

  const res = await chrome.runtime.sendMessage({ type: 'LOOKUP', text: q });
  $('btn-quick-lookup').disabled = false;
  $('btn-quick-lookup').textContent = 'Tra';

  if (!res || !res.ok) {
    $('quick-error-msg').className = 'msg err';
    $('quick-error-msg').textContent = (res && res.error) || 'Chưa tìm thấy từ này.';
    return;
  }

  currentLookupResult = res;
  $('res-term').textContent = res.term || q;
  $('res-pos').textContent = res.posLabel || (res.mode === 'phrase' ? 'Cụm từ' : '');
  $('res-pos').style.display = (res.posLabel || res.mode === 'phrase') ? 'inline-block' : 'none';
  $('res-ipa').textContent = res.ipa ? `/${res.ipa.replace(/^\/|\/$/g, '')}/` : '';
  $('res-meaning').textContent = res.meaningVi || res.translation || res.definitionEn || '';
  $('res-def').textContent = (res.definitionEn && res.definitionEn !== res.meaningVi) ? res.definitionEn : '';
  $('res-def').style.display = (res.definitionEn && res.definitionEn !== res.meaningVi) ? 'block' : 'none';

  if (res.example) {
    $('res-example-box').hidden = false;
    $('res-example').textContent = res.example;
    $('res-example-vi').textContent = res.exampleVi || '';
    $('res-example-vi').style.display = res.exampleVi ? 'block' : 'none';
  } else {
    $('res-example-box').hidden = true;
  }

  $('btn-res-save').hidden = res.mode !== 'word';
  $('btn-res-save').disabled = false;
  $('btn-res-save').textContent = '💾 Lưu vào QuizFast';
  $('quick-save-msg').textContent = '';
  $('quick-result').hidden = false;

  // Tự động phát âm từ vừa tra
  playAudio(res.term || q, res.audioUrl, res.audioFallbackUrl);
}

document.addEventListener('DOMContentLoaded', async () => {
  // 1. Nút kết nối tự động trong ô nhỏ
  $('btn-connect').addEventListener('click', async () => {
    const btn = $('btn-connect');
    btn.disabled = true;
    $('connect-msg').className = 'msg';
    $('connect-msg').textContent = 'Đang tự động phát hiện tài khoản QuizFast…';
    const res = await chrome.runtime.sendMessage({ type: 'AUTO_CONNECT' });
    btn.disabled = false;
    if (res && res.ok) {
      $('connect-msg').className = 'msg ok';
      $('connect-msg').textContent = '✅ Kết nối thành công!';
      setTimeout(() => {
        enterMain(res.username);
      }, 350);
    } else {
      $('connect-msg').className = 'msg err';
      $('connect-msg').textContent = (res && res.error) || 'Chưa tìm thấy phiên đăng nhập. Vui lòng mở trang web QuizFast và đăng nhập trước nhé.';
    }
  });

  // 2. Tra từ nhanh trong popup
  $('btn-quick-lookup').addEventListener('click', doQuickLookup);
  $('quick-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doQuickLookup();
  });

  // 3. Nút phát âm từ & câu ví dụ
  $('btn-res-audio').addEventListener('click', () => {
    if (!currentLookupResult) return;
    playAudio(currentLookupResult.term, currentLookupResult.audioUrl, currentLookupResult.audioFallbackUrl);
  });
  $('btn-res-example-audio').addEventListener('click', () => {
    if (!currentLookupResult || !currentLookupResult.example) return;
    const fallback = getGoogleTtsUrl(currentLookupResult.example, 'en');
    playAudio(currentLookupResult.example, null, fallback);
  });

  // 4. Lưu từ trực tiếp từ popup
  $('btn-res-save').addEventListener('click', async () => {
    if (!currentLookupResult) return;
    const btn = $('btn-res-save');
    btn.disabled = true;
    btn.textContent = 'Đang lưu…';
    const saveRes = await chrome.runtime.sendMessage({
      type: 'SAVE',
      payload: {
        ...currentLookupResult,
        setId: $('set-select').value || undefined,
      },
    });
    if (saveRes && saveRes.needLogin) {
      showConnectExpired(saveRes.error);
      return;
    }
    if (saveRes && saveRes.ok) {
      $('quick-save-msg').className = 'msg ok';
      $('quick-save-msg').textContent = saveRes.duplicate
        ? `Đã có "${currentLookupResult.term}" trong bộ "${saveRes.setTitle || ''}".`
        : `✓ Đã lưu "${currentLookupResult.term}" vào bộ "${saveRes.setTitle || ''}".`;
      btn.textContent = '✓ Đã lưu';
      loadSets(); // Refresh card count
    } else {
      $('quick-save-msg').className = 'msg err';
      $('quick-save-msg').textContent = (saveRes && saveRes.error) || 'Lưu thất bại.';
      btn.disabled = false;
      btn.textContent = '💾 Thử lưu lại';
    }
  });

  // 5. Chọn bộ từ đích
  $('set-select').addEventListener('change', async () => {
    const s = lastSets.find((x) => x.id === $('set-select').value);
    await chrome.runtime.sendMessage({ type: 'SET_TARGET', setId: $('set-select').value, setTitle: s ? s.title : '' });
    $('set-msg').className = 'msg ok';
    $('set-msg').textContent = 'Từ mới sẽ lưu vào bộ "' + (s ? s.title : '') + '".';
  });

  // 6. Tạo bộ từ mới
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

  // 7. Trang web đã tắt tra từ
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

  // 8. Đăng xuất / ngắt kết nối
  $('btn-disconnect').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'LOGOUT' });
    location.reload();
  });

  // Kiểm tra trạng thái đăng nhập khi mở popup
  const st = await chrome.runtime.sendMessage({ type: 'AUTH_STATE' });
  if (st && st.loggedIn) {
    enterMain(st.username);
  }
});