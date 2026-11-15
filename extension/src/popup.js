// QuizFast Extension — Popup
const $ = (id) => document.getElementById(id);
let lastSets = [];
let activeAudio = null;
let currentLookupResult = null;
let folders = [];
let target = { setId: '', setTitle: 'import' };
let lastSavedId = null;
let lookupSeq = 0;
let sessionSeq = 0;
let pendingText = '';

async function request(message) {
  try { return await chrome.runtime.sendMessage(message); }
  catch (_) { return { ok: false, error: 'Extension vừa được cập nhật. Đóng ô này rồi mở lại để tiếp tục.' }; }
}

function updateStats(stats) {
  if (stats) $('stats').textContent = `Hôm nay thêm ${stats.todayAdded} từ · Đang lưu ${stats.retained} từ`;
}

function updateTarget() {
  $('destination-label').textContent = target.setId ? target.setTitle : 'import từ extension / import';
  $('btn-res-save').textContent = `Lưu vào ${target.setTitle || 'import'}`;
}

function showConnection(auth) {
  $('view-main').hidden = false;
  $('view-connect').hidden = !!auth?.loggedIn;
  $('view-account').hidden = !auth?.loggedIn;
  $('who').textContent = auth?.username || '';
  if (auth?.needLogin) $('connect-msg').textContent = auth.error || 'Kết nối lại để lưu. Bạn vẫn có thể tra từ.';
}

function renderSets() {
  const select = $('set-select');
  select.innerHTML = '';
  const option = (id, title) => { const el = document.createElement('option'); el.value = id; el.textContent = title; return el; };
  select.appendChild(option('', 'import từ extension / import (mặc định)'));
  const search = $('set-search').value.trim().toLocaleLowerCase();
  const matches = lastSets.filter(s => s.title.toLocaleLowerCase().includes(search));
  const grouped = new Set();
  for (const folder of folders) {
    const members = matches.filter(s => (s.folderIds || []).includes(folder.id));
    if (!members.length) continue;
    const group = document.createElement('optgroup'); group.label = folder.name;
    for (const s of members) { group.appendChild(option(s.id, `${s.title} (${s.cards} từ)`)); grouped.add(s.id); }
    select.appendChild(group);
  }
  for (const s of matches.filter(s => !grouped.has(s.id))) select.appendChild(option(s.id, `${s.title} (${s.cards} từ)`));
  select.value = target.setId || '';
  const folderSelect = $('new-set-folder'); folderSelect.innerHTML = '';
  folderSelect.appendChild(option('', 'import từ extension'));
  for (const f of folders) folderSelect.appendChild(option(f.id, f.name));
}

async function loadSets() {
  const seq = sessionSeq;
  const res = await request({ type: 'SETS_LIST' });
  if (seq !== sessionSeq) return;
  if (!res?.ok || !Array.isArray(res.sets)) {
    if (res?.needLogin) showConnection(res);
    $('set-msg').textContent = res?.error || 'Chưa tải được thư viện. Bấm Tải lại danh sách.';
    return;
  }
  lastSets = res.sets; folders = res.folders || [];
  updateStats(res.stats);
  const selected = await request({type:'TARGET_GET'});
  if (seq !== sessionSeq) return;
  if (selected?.ok) target = selected;
  renderSets(); updateTarget();
  $('set-msg').textContent = target.setId && !lastSets.some(s => s.id === target.setId)
    ? 'Bộ đã chọn không còn tồn tại. Chọn lại hoặc dùng bộ import.' : '';
}

async function persistDraft() {
  try { await chrome.storage.session.set({ qfLookupDraft: { text: $('quick-input').value, result: currentLookupResult, lastSavedId } }); } catch (_) {}
}

function renderResult(res) {
  currentLookupResult = res;
  $('res-term').textContent = res.term || res.original || $('quick-input').value;
  $('res-pos').textContent = res.posLabel || '';
  $('res-ipa').textContent = res.ipa || (res.mode === 'word' ? 'Chưa có phiên âm' : '');
  $('res-meaning').textContent = res.meaningVi || res.translation || res.definitionEn || '';
  $('res-def').textContent = res.definitionEn && res.definitionEn !== res.meaningVi ? res.definitionEn : '';
  $('res-example-box').hidden = !res.example;
  $('res-example').textContent = res.example || '';
  $('res-example-vi').textContent = res.exampleVi || '';
  $('btn-res-save').hidden = res.mode !== 'word';
  $('btn-res-save').disabled = !(res.meaningVi || res.definitionEn);
  $('quick-result').hidden = false;
  updateTarget();
}

async function doQuickLookup() {
  const text = $('quick-input').value.trim();
  if (!text || text === pendingText) return;
  const seq = ++lookupSeq;
  pendingText = text;
  $('quick-error-msg').textContent = 'Đang tra…';
  $('btn-res-save').disabled = true;
  $('btn-quick-lookup').disabled = true;
  $('btn-quick-lookup').textContent = 'Đang tra';
  try {
    const res = await request({ type:'LOOKUP', text });
    if (seq !== lookupSeq) return;
    if (!res?.ok) { $('quick-error-msg').textContent = res?.error || 'Chưa tra được. Bấm Tra để thử lại.'; return; }
    renderResult(res);
    if (res.example && !res.exampleVi) request({type:'TRANSLATE_EXAMPLE',text:res.example}).then(translated=>{
      if (seq===lookupSeq && currentLookupResult===res && translated?.ok) {
        res.exampleVi=translated.translation;$('res-example-vi').textContent=translated.translation;persistDraft();
      }
    });
    $('quick-error-msg').textContent = '';
    $('quick-save-msg').textContent = '';
    await persistDraft();
  } finally {
    if (seq === lookupSeq) {
      pendingText = '';
      $('btn-quick-lookup').disabled = false;
      $('btn-quick-lookup').textContent = 'Tra';
    }
  }
}

async function renderDisabledSites() {
  const res = await request({type:'GET_DISABLED_HOSTS'});
  const hosts = res?.hosts || [];
  $('disabled-sites-list').innerHTML = '';
  $('disabled-sites-empty').hidden = hosts.length > 0;
  for (const host of hosts) {
    const li = document.createElement('li'); li.className = 'row';
    const name = document.createElement('span'); name.textContent = host; name.style.flex = '1';
    const button = document.createElement('button'); button.className = 'link'; button.textContent = 'Bật lại';
    button.addEventListener('click', async () => { await request({type:'ENABLE_SITE',host}); renderDisabledSites(); });
    li.appendChild(name);li.appendChild(button);$('disabled-sites-list').appendChild(li);
  }
}

chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area !== 'local' || !changes.qfAccountIdentity?.oldValue || changes.qfAccountIdentity.oldValue === changes.qfAccountIdentity.newValue) return;
  sessionSeq++; lookupSeq++; pendingText=''; currentLookupResult=null;lastSavedId=null;stopAudio();
  lastSets=[];folders=[];target={setId:'',setTitle:'import'};
  $('quick-result').hidden=true;$('btn-review').hidden=true;$('quick-input').value='';
  $('btn-quick-lookup').disabled=false;$('btn-quick-lookup').textContent='Tra';
  $('stats').textContent='Kết nối để xem số từ đã lưu';
  request({type:'AUTH_STATE'}).then(auth=>{showConnection(auth);if(auth?.loggedIn)loadSets();});
});

document.addEventListener('DOMContentLoaded', async () => {
  $('btn-quick-lookup').addEventListener('click', doQuickLookup);
  $('quick-input').addEventListener('keydown', event => { if (event.key === 'Enter') doQuickLookup(); });
  $('quick-input').addEventListener('input', () => persistDraft());
  $('btn-res-audio').addEventListener('click', () => {
    if (currentLookupResult) playAudio(currentLookupResult.term || currentLookupResult.original, currentLookupResult.audioUrl, currentLookupResult.audioFallbackUrl);
  });
  $('btn-res-example-audio').addEventListener('click', () => {
    if (currentLookupResult?.example) playAudio(currentLookupResult.example, getGoogleTtsUrl(currentLookupResult.example));
  });
  $('btn-connect').addEventListener('click', async () => {
    $('btn-connect').disabled = true; $('connect-msg').textContent = 'Đang kết nối…';
    const res = await request({type:'AUTO_CONNECT'});
    $('btn-connect').disabled = false;
    if (res?.ok) { sessionSeq++; showConnection({loggedIn:true,username:res.username}); $('connect-msg').textContent=''; await loadSets(); }
    else $('connect-msg').textContent = res?.error || 'Mở QuizFast và đăng nhập trước khi kết nối.';
  });
  $('btn-disconnect').addEventListener('click', async () => {
    await request({type:'LOGOUT'}); sessionSeq++; lookupSeq++; stopAudio();
    currentLookupResult=null;lastSavedId=null;lastSets=[];folders=[];target={setId:'',setTitle:'import'};
    $('quick-result').hidden=true;$('btn-review').hidden=true;$('quick-input').value='';
    $('stats').textContent='Kết nối để xem số từ đã lưu';showConnection({loggedIn:false});
    renderSets();updateTarget();await persistDraft();
  });
  $('btn-res-save').addEventListener('click', async () => {
    if (!currentLookupResult || $('btn-res-save').disabled) return;
    const seq = sessionSeq; const result = currentLookupResult;
    $('btn-res-save').disabled=true;$('quick-save-msg').textContent='Đang lưu…';
    const res = await request({type:'SAVE',payload:{...result,setId:target.setId}});
    if (seq !== sessionSeq || currentLookupResult !== result) return;
    $('btn-res-save').disabled=false;
    if (res?.ok) {
      lastSavedId=res.setId;updateStats(res.stats);
      $('quick-save-msg').className='msg ok';
      $('quick-save-msg').textContent=res.duplicate ? `Từ này đã có trong ${res.setTitle}.` : `Đã lưu vào ${res.setTitle}.`;
      $('btn-review').hidden=!lastSavedId;
      await persistDraft();
    } else {
      $('quick-save-msg').className='msg err';$('quick-save-msg').textContent=res?.error || 'Chưa lưu được. Bấm Lưu để thử lại.';
      if(res?.needLogin) showConnection(res);
    }
  });
  $('btn-review').addEventListener('click', () => {if(lastSavedId) request({type:'OPEN_STUDY',setId:lastSavedId});});
  $('btn-today').addEventListener('click', () => request({type:'OPEN_TODAY'}));
  $('btn-change-target').addEventListener('click', async () => { $('target-controls').hidden=!$('target-controls').hidden; if(!$('target-controls').hidden) await loadSets(); });
  $('set-search').addEventListener('input',renderSets);
  $('set-select').addEventListener('change',async () => {
    const s=lastSets.find(s=>s.id===$('set-select').value);
    target={setId:s?.id || '',setTitle:s?.title || 'import'};
    const res=await request({type:'SET_TARGET',...target});
    if(res?.ok) {updateTarget();$('set-msg').textContent=`Từ tiếp theo sẽ lưu vào ${target.setTitle}.`;}
  });
  $('btn-refresh-sets').addEventListener('click',loadSets);
  $('btn-new-set').addEventListener('click',()=>{$('new-set-form').hidden=!$('new-set-form').hidden;});
  $('btn-create-set').addEventListener('click',async()=>{
    const title=$('new-set-title').value.trim();if(!title)return;
    $('btn-create-set').disabled=true;
    const res=await request({type:'SET_CREATE',title,folderId:$('new-set-folder').value || null});
    $('btn-create-set').disabled=false;
    if(res?.ok && res.set){target={setId:res.set.id,setTitle:res.set.title};await request({type:'SET_TARGET',...target});$('new-set-form').hidden=true;$('new-set-title').value='';await loadSets();}
    else $('set-msg').textContent=res?.error || 'Chưa tạo được bộ từ.';
  });
  $('btn-toggle-sites').addEventListener('click',()=>{$('disabled-sites-box').hidden=!$('disabled-sites-box').hidden;if(!$('disabled-sites-box').hidden)renderDisabledSites();});
  const auth=await request({type:'AUTH_STATE'});showConnection(auth);
  try {
    const {qfLookupDraft:draft}=await chrome.storage.session.get('qfLookupDraft');
    if(draft){$('quick-input').value=draft.text || '';if(draft.result)renderResult(draft.result);lastSavedId=draft.lastSavedId || null;$('btn-review').hidden=!lastSavedId;}
  } catch (_) {}
  if(auth?.loggedIn) await loadSets();
  $('quick-input').focus();
});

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

function recordAudioDiag(tier) {
  try {
    if (!chrome.storage?.local) return;
    chrome.storage.local.get('qfAudioDiag', (st) => {
      const diag = (st && st.qfAudioDiag) || { tier1Fails: 0, tier2Fails: 0, tier3Fails: 0, lastFailAt: 0 };
      if (tier === 'tier1') diag.tier1Fails = Math.min((diag.tier1Fails || 0) + 1, 99999);
      if (tier === 'tier2') diag.tier2Fails = Math.min((diag.tier2Fails || 0) + 1, 99999);
      if (tier === 'tier3') diag.tier3Fails = Math.min((diag.tier3Fails || 0) + 1, 99999);
      diag.lastFailAt = Date.now();
      chrome.storage.local.set({ qfAudioDiag: diag });
    });
  } catch (_) {}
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
      u.onerror = () => { recordAudioDiag('tier3'); };
      window.speechSynthesis.speak(u);
    } catch (_) {
      recordAudioDiag('tier3');
    }
  };
  const playFallback = () => {
    if (fellBack) return;
    fellBack = true;
    if (fallbackUrl && fallbackUrl !== primaryUrl) {
      try {
        activeAudio = new Audio(fallbackUrl);
        activeAudio.onerror = () => { recordAudioDiag('tier2'); tryWebSpeech(); };
        activeAudio.play().catch(() => { recordAudioDiag('tier2'); tryWebSpeech(); });
      } catch (_) {
        recordAudioDiag('tier2');
        tryWebSpeech();
      }
    } else {
      tryWebSpeech();
    }
  };

  if (primaryUrl) {
    try {
      activeAudio = new Audio(primaryUrl);
      activeAudio.onerror = () => { recordAudioDiag('tier1'); playFallback(); };
      activeAudio.play().catch(() => { recordAudioDiag('tier1'); playFallback(); });
    } catch (_) {
      recordAudioDiag('tier1');
      playFallback();
    }
  } else if (fallbackUrl) {
    try {
      activeAudio = new Audio(fallbackUrl);
      activeAudio.onerror = () => { recordAudioDiag('tier2'); tryWebSpeech(); };
      activeAudio.play().catch(() => { recordAudioDiag('tier2'); tryWebSpeech(); });
    } catch (_) {
      recordAudioDiag('tier2');
      tryWebSpeech();
    }
  } else {
    tryWebSpeech();
  }
}
