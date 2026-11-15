import { toast } from './toast.js';
import { parseCardTerm } from './termParser.js';
import { resolveSetDisplayName, cleanIpaForExport } from './exportFolderEngine.js';

const STORAGE_KEY_SETS = 'quizlet_jenny_sets_v1';
const STORAGE_KEY_ACTIVE = 'quizlet_jenny_active_set_id_v1';
const STORAGE_KEY_SETTINGS = 'quizlet_jenny_settings_v1';
const STORAGE_KEY_STUDY_MODE = 'quizlet_study_mode_v1';
const STORAGE_KEY_FOLDERS = 'quizlet_folders_v1';
export const STORAGE_KEY_DELETED_FOLDERS = 'quizlet_deleted_folder_ids_v1';
const STORAGE_KEY_HELP_SEEN = 'quizfast_help_seen_v1';
const STORAGE_KEY_RECENT_LEARNED = 'quizlet_recent_learned_cards_v1';
const STORAGE_KEY_SESSION_PROGRESS = 'quizfast_session_progress_v1';
const STORAGE_KEY_SPELLING_PROGRESS = 'quizfast_spelling_progress_v1';
const LEGACY_TOMBSTONE_MIGRATION_KEY = (uid) => `quizfast_legacy_tombstones_migrated_v1_${uid}`;
const LEGACY_DELETED_SET_KEY = 'quizlet_deleted_set_ids_v1';

export function getEffectiveUserId(explicitUserId = null) {
  if (explicitUserId) return String(explicitUserId);
  try {
    if (typeof localStorage !== 'undefined') {
      const userRaw = localStorage.getItem('quizfast_user_v1');
      if (userRaw) {
        const u = JSON.parse(userRaw);
        if (u && u.id) return String(u.id);
      }
    }
  } catch {}
  return 'guest';
}

export function getUserSetsKey(userId = null) {
  const uid = getEffectiveUserId(userId);
  return `quizfast_sets_u_${uid}`;
}

export function getUserFoldersKey(userId = null) {
  const uid = getEffectiveUserId(userId);
  return `quizfast_folders_u_${uid}`;
}

export function getUserActiveSetKey(userId = null) {
  const uid = getEffectiveUserId(userId);
  return `quizfast_active_set_u_${uid}`;
}

export function getUserDeletedFoldersKey(userId = null) {
  const uid = getEffectiveUserId(userId);
  return `quizfast_deleted_folders_u_${uid}`;
}

export function getUserDeletedSetsKey(userId = null) {
  const uid = getEffectiveUserId(userId);
  return `quizfast_deleted_sets_u_${uid}`;
}

export function clearUserData(userId = null) {
  if (typeof localStorage === 'undefined') return;
  const uid = getEffectiveUserId(userId);
  localStorage.removeItem(getUserSetsKey(uid));
  localStorage.removeItem(getUserFoldersKey(uid));
  localStorage.removeItem(getUserActiveSetKey(uid));
  localStorage.removeItem(getUserDeletedFoldersKey(uid));
  localStorage.removeItem(getUserDeletedSetsKey(uid));
  // Đồng thời dọn dẹp khóa cũ nếu có
  if (uid === 'guest') {
    localStorage.removeItem(STORAGE_KEY_SETS);
    localStorage.removeItem(STORAGE_KEY_FOLDERS);
    localStorage.removeItem(STORAGE_KEY_ACTIVE);
    localStorage.removeItem(STORAGE_KEY_DELETED_FOLDERS);
    localStorage.removeItem('quizlet_deleted_set_ids_v1');
  }
}

export const AUXILIARY_CACHE_KEYS = [
  'quizfast_search_cache',
  'quizfast_ai_cache',
  'quizfast_ai_memo',
  'quizfast_recent_searches',
  'quizlet_recent_learned_cards_v1',
];

export const AUXILIARY_CACHE_PREFIXES = [
  'quizfast_search_',
  'quizfast_ai_',
  'quizfast_cache_',
];

export function isQuotaExceededError(e) {
  if (!e) return false;
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    e.number === -2147024882 ||
    (typeof e.message === 'string' && /quota/i.test(e.message))
  );
}

export function purgeAuxiliaryCaches() {
  if (typeof localStorage === 'undefined') return 0;
  let purgedCount = 0;
  const criticalKeys = new Set([
    STORAGE_KEY_SETS,
    STORAGE_KEY_FOLDERS,
    STORAGE_KEY_DELETED_FOLDERS,
    STORAGE_KEY_SETTINGS,
    STORAGE_KEY_ACTIVE,
    'quizfast_user_v1',
    'quizfast_token_v1',
  ]);

  try {
    // 1. Purge known exact auxiliary keys
    for (const key of AUXILIARY_CACHE_KEYS) {
      try {
        if (localStorage.getItem(key) !== null) {
          localStorage.removeItem(key);
          purgedCount++;
        }
      } catch {}
    }

    // 2. Scan localStorage for auxiliary prefixes if supported
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !criticalKeys.has(k) && AUXILIARY_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        try {
          localStorage.removeItem(k);
          purgedCount++;
        } catch {}
      }
    }
  } catch (err) {
    console.warn('[Storage] Error during emergency cache purge:', err);
  }

  return purgedCount;
}

export function safeSetItem(key, value) {
  if (typeof localStorage === 'undefined') {
    return false;
  }

  let serialized;
  if (typeof value === 'string') {
    serialized = value;
  } else {
    try {
      serialized = JSON.stringify(value);
    } catch (err) {
      console.error(`[Storage] Failed to stringify value for key "${key}":`, err);
      return false;
    }
  }

  // Attempt 1: Standard save
  try {
    localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      console.error(`[Storage] Non-quota error saving "${key}":`, err);
      return false;
    }

    console.warn(`[Storage] QuotaExceededError encountered while saving "${key}". Initiating emergency purge...`);

    // Emergency Cache Purging: Clear auxiliary caches
    purgeAuxiliaryCaches();

    // Attempt 2: Retry after clearing auxiliary caches
    try {
      localStorage.setItem(key, serialized);
      console.info(`[Storage] Emergency purge successful. Key "${key}" saved.`);
      return true;
    } catch (secondErr) {
      if (!isQuotaExceededError(secondErr)) {
        console.error(`[Storage] Non-quota error on retry for "${key}":`, secondErr);
        return false;
      }

      // Escalation Level 2: If key is critical (sets or folders), prune non-essential session progress
      const isCriticalDataKey =
        key === STORAGE_KEY_SETS ||
        key === STORAGE_KEY_FOLDERS ||
        (typeof key === 'string' && (key.startsWith('quizfast_sets_u_') || key.startsWith('quizfast_folders_u_')));

      if (isCriticalDataKey) {
        try {
          localStorage.removeItem(STORAGE_KEY_SESSION_PROGRESS);
        } catch {}

        try {
          localStorage.setItem(key, serialized);
          console.info(`[Storage] Critical save succeeded after session progress purge for "${key}".`);
          return true;
        } catch {}
      }

      // Quota is completely full: Gracefully notify without crashing React
      console.error(`[Storage] LocalStorage quota completely exhausted. Could not save "${key}".`, secondErr);

      try {
        toast('Bộ nhớ trình duyệt đã đầy (5MB). Vui lòng dọn dẹp để không mất dữ liệu.', {
          type: 'error',
          key: 'storage_quota_exceeded',
        });
      } catch {}

      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try {
          window.dispatchEvent(new CustomEvent('storage-quota-exceeded', { detail: { key } }));
        } catch {}
      }

      return false;
    }
  }
}

export function hasSeenHelp() {
  try {
    return localStorage.getItem(STORAGE_KEY_HELP_SEEN) === 'true';
  } catch {
    return false;
  }
}

export function markHelpSeen() {
  try {
    safeSetItem(STORAGE_KEY_HELP_SEEN, 'true');
  } catch {
    // localStorage blocked -> bỏ qua, lần sau help hiện lại cũng không sao
  }
}

export const BT18_IPA_MAP = {
  "adapt (v)\nThis movie was adapted from a famous novel.": "/əˈdæpt/",
  "amusement (n)\nThe children watched the clown with great amusement.": "/əmˈjuzmənt/",
  "be inclined to do something\nShe is inclined to believe his excuses.": "/bi ˌɪnˈklaɪnd tɪ du ˈsəmθɪŋ/",
  "be named after something/somebody\nThe school was named after a famous writer.": "/bi neɪmd ˈæftər ˈsəmθɪŋ ˈsəmˌbɑdi/",
  "be supposed to do something\nYou are supposed to finish your homework before class.": "/bi səˈpoʊzd tɪ du ˈsəmθɪŋ/",
  "campaigning (n)\nHis campaigning for animal rights attracted many supporters.": "/kæmˈpeɪnɪŋ/",
  "company (n)\nHe joined a company of actors and traveled across the country.": "/ˈkəmpəˌni/",
  "cover (v)\nThe book covers many topics about history.": "/ˈkəvər/",
  "debtor (n)\nThe debtor must pay back the money within a month.": "/ˈdɛtər/",
  "draw on something (phrasal v)\nShe drew on her experience to solve the problem.": "/drɔ ɔn ˈsəmθɪŋ/",
  "fall asleep (v)\nI fell asleep while watching TV.": "/fɔl əsˈlip/",
  "find out (v)\nI found out the truth about the accident.": "/faɪnd aʊt/",
  "for the moment\nLet's stay here for the moment and decide later.": "/fər ðə ˈmoʊmənt/",
  "fortune (n)\nHe made a fortune from his business.": "/ˈfɔrʧən/",
  "guardian (n)\nHer uncle is her legal guardian.": "/ˈgɑrdiən/",
  "heroine (n)\nThe heroine of the story is a brave young girl.": "/ˈhɛroʊən/",
  "household (n)\nThere are four people in my household.": "/ˈhaʊsˌhoʊld/",
  "inherit (v)\nHe inherited a house from his grandfather.": "/ˌɪnˈhɛrət/",
  "lead-in (n)\nThe teacher gave a short lead-in before starting the lesson.": "/lɛd ɪn/",
  "medical condition (n)\nHe has a serious medical condition.": "/ˈmɛdɪkəl kənˈdɪʃən/",
  "nor\nEmma doesn't like parties, nor does she enjoy crowds.": "/nɔr/",
  "presumably (adv)\nPresumably, he will come to the meeting.": "/prɪˈzuməbli/",
  "publicise (v)\nThey publicised the event on social media.": "/ˈpəblɪˌsaɪz/",
  "put somebody in charge of something\nThey put John in charge of the project.": "/pʊt ˈsəmˌbɑdi ɪn ʧɑrʤ əv ˈsəmθɪŋ/",
  "quotation (n)\nShe included a quotation from Shakespeare in her essay.": "/kwoʊˈteɪʃən/",
  "reform (n)\nThe government introduced new education reforms.": "/rɪˈfɔrm/",
  "satire (n)\nThe book is a satire about politics.": "/ˈsæˌtaɪər/",
  "selfishness (n)\nHis selfishness made him lose many friends.": "/ˈsɛlfɪʃnəs/",
  "straight away\nCall me straight away if you need help.": "/streɪt əˈweɪ/",
  "touring (adj - đứng trước n)\nThe touring musicians will perform in five cities.": "/ˈtʊrɪŋ/"
};

import { DEFAULT_GUEST_SETS, ALL_TEST_SETS, KOKORO_TRIAL_SET } from './defaultSetsData.js';
export { DEFAULT_GUEST_SETS, ALL_TEST_SETS, KOKORO_TRIAL_SET };

export const DEFAULT_INITIAL_SETS = DEFAULT_GUEST_SETS;

export function getSets(userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    const isLoggedIn = uid !== 'guest';

    // Deleted set ids tracked so auto-inject (guest) never resurrects them
    const deletedIds = new Set(getDeletedSetIds(uid));

    // 1. Phân vùng Khách (Guest Partition)
    if (!isLoggedIn) {
      const guestKey = getUserSetsKey('guest');
      const raw = localStorage.getItem(guestKey);
      // Truly absent data (first launch ever as guest): seed defaults respecting tombstones
      if (raw === null) {
        const seeded = DEFAULT_GUEST_SETS.filter((s) => !deletedIds.has(s.id));
        saveSets(seeded, 'guest');
        return seeded;
      }

      let parsed = json_safe_parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }

      // Valid empty remains empty: if guest intentionally cleared/deleted all sets
      if (parsed.length === 0) {
        return [];
      }

      // Auto-clean sets and cards (Sheet title recovery, IPA unsticking, bracketed IPA extraction, deterministic ID normalization)
      const { sanitized, hasModifications } = sanitizeSetsData(parsed);
      let guestSets = sanitized;
      let changed = hasModifications;

      // Filter out any sets that match guest tombstones
      if (deletedIds.size > 0) {
        const beforeTombstones = guestSets.length;
        guestSets = guestSets.filter((s) => s && s.id && !deletedIds.has(s.id));
        if (guestSets.length !== beforeTombstones) {
          changed = true;
        }
      }

      if (changed) {
        saveSets(guestSets, 'guest');
      }

      return guestSets;
    }

    // 2. Phân vùng Tài khoản đã đăng nhập (Strict User Namespacing)
    const userSetsKey = getUserSetsKey(uid);
    const raw = localStorage.getItem(userSetsKey);
    if (!raw) {
      // Tài khoản mới tinh trên máy này: KHÔNG đọc trộm dữ liệu của user khác
      return [];
    }
    let parsed = json_safe_parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    // Auto-clean sets and cards (Sheet title recovery, IPA unsticking, bracketed IPA extraction)
    const { sanitized, hasModifications } = sanitizeSetsData(parsed);
    if (hasModifications) {
      parsed = sanitized;
      saveSets(parsed, uid);
    }

    return parsed;
  } catch (e) {
    console.error('Error loading sets from localStorage', e);
    return [];
  }
}

export function deterministicSetId(set, index = 0) {
  const cardsSample = Array.isArray(set?.cards)
    ? set.cards.slice(0, 5).map((c) => c?.term || '').join('|')
    : '';
  const seed = `${set?.title || ''}:${cardsSample}:${index}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  const hex = hash.toString(16).padStart(8, '0');
  return `set_repaired_${hex}`;
}

export function sanitizeSetsData(sets) {
  if (!Array.isArray(sets)) return { sanitized: [], hasModifications: sets != null };
  let hasModifications = false;

  const validSets = [];
  for (let idx = 0; idx < sets.length; idx++) {
    const s = sets[idx];
    if (!s || typeof s !== 'object') continue;
    let item = s;
    if (!item.id) {
      hasModifications = true;
      item = { ...item, id: deterministicSetId(item, idx) };
    }
    validSets.push(item);
  }

  if (validSets.length !== sets.length) {
    hasModifications = true;
  }

  const sanitized = validSets.map((set) => {
    let setChanged = false;
    let newTitle = set.title;


    // 1. Resolve clean title using resolveSetDisplayName (strips [quizlet:...], recovers Sheet title from description/sheetTitle)
    const cleanTitle = resolveSetDisplayName(set);
    if (cleanTitle && cleanTitle !== 'deck' && cleanTitle !== set.title) {
      newTitle = cleanTitle;
      setChanged = true;
    }

    // 2. Sanitize cards (filter out null/invalid entries, clean term, ipa, example)
    let newCards = Array.isArray(set.cards) ? set.cards : [];
    if (!Array.isArray(set.cards)) {
      setChanged = true;
    } else {
      const validCards = set.cards.filter((c) => c && typeof c === 'object' && c.id !== null && c.id !== undefined && String(c.id).trim() !== '');
      if (validCards.length !== set.cards.length) {
        setChanged = true;
      }
      newCards = validCards.map((card) => {
        let cardChanged = false;
        let term = card.term || '';
        let ipa = card.ipa || '';
        let example = card.example || '';

        // a. Extract inline bracketed IPA [ipa] or POS and separate example from term
        const parsed = parseCardTerm(term);
        if (parsed.inlineIpa) {
          // If term has bracketed inline IPA e.g. "phenomenon [fəˈnɑməˌnɑn] (n)",
          // use it as card.ipa (author-provided has highest fidelity!)
          if (ipa !== parsed.inlineIpa) {
            ipa = parsed.inlineIpa;
            cardChanged = true;
          }
          const cleanHeadword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || term);
          if (cleanHeadword && cleanHeadword !== term) {
            term = cleanHeadword;
            cardChanged = true;
          }
        } else if (term.includes('\n') || (term.includes('[') && term.includes(']'))) {
          // Clean up multiline term or trailing brackets
          const cleanHeadword = parsed.pos ? `${parsed.cleanWord} (${parsed.pos.tag})` : (parsed.cleanWord || term);
          if (cleanHeadword && cleanHeadword !== term) {
            term = cleanHeadword;
            cardChanged = true;
          }
        }

        // If parsed discovered an example sentence in term and card.example was empty
        if (parsed.exampleText && (!example || !example.trim())) {
          example = parsed.exampleText;
          cardChanged = true;
        }

        // b. Clean IPA if it contains newlines or attached/leaked example sentence
        if (ipa) {
          const cleanedIpa = cleanIpaForExport(ipa);
          if (cleanedIpa !== ipa) {
            // Unstick leaked example sentence if card.example is empty
            if (!example || !example.trim()) {
              const leaked = ipa.replace(cleanedIpa, '').replace(/^[\]\/\s]+/, '').trim();
              if (leaked && leaked.split(/\s+/).length >= 2) {
                example = leaked;
              }
            }
            ipa = cleanedIpa;
            cardChanged = true;
          }
        }

        if (cardChanged) {
          setChanged = true;
          return { ...card, term, ipa, example };
        }
        return card;
      });
    }

    if (setChanged) {
      hasModifications = true;
      return { ...set, title: newTitle, cards: newCards };
    }
    return set;
  });

  return { sanitized, hasModifications };
}

function json_safe_parse(str) {
  try {
    return JSON.parse(str);
  } catch (e) {
    return null;
  }
}

export function saveSets(sets, userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    // Cancel any pending debounced save for this user so immediate save takes precedence
    if (saveSetsTimer && (pendingSetsUserId === uid || pendingSetsUserId === null)) {
      clearTimeout(saveSetsTimer);
      saveSetsTimer = null;
      pendingSetsToSave = null;
      pendingSetsUserId = null;
    }
    const key = getUserSetsKey(uid);
    const success = safeSetItem(key, sets);
    return success;
  } catch (e) {
    console.error('Error saving sets to localStorage', e);
    return false;
  }
}

// Ghi đĩa debounce cho hot path (chấm SRS từng thẻ): gom nhiều lần chấm trong 500ms
// thành 1 lần stringify. State thật nằm ở React state + sync cloud, localStorage chỉ
// để reload nên delay 500ms an toàn. Flush khi ẩn tab/đóng trang (mobile Safari dùng pagehide).
let pendingSetsToSave = null;
let pendingSetsUserId = null;
let saveSetsTimer = null;

export function scheduleSaveSets(sets, delayMs = 500, userId = null) {
  pendingSetsToSave = sets;
  pendingSetsUserId = userId;
  if (saveSetsTimer) clearTimeout(saveSetsTimer);
  saveSetsTimer = setTimeout(() => {
    saveSetsTimer = null;
    if (pendingSetsToSave) {
      const toSave = pendingSetsToSave;
      const targetUid = pendingSetsUserId;
      pendingSetsToSave = null;
      pendingSetsUserId = null;
      saveSets(toSave, targetUid);
    }
  }, delayMs);
}

export function flushPendingSets() {
  if (saveSetsTimer) {
    clearTimeout(saveSetsTimer);
    saveSetsTimer = null;
  }
  if (pendingSetsToSave) {
    const toSave = pendingSetsToSave;
    const targetUid = pendingSetsUserId;
    pendingSetsToSave = null;
    pendingSetsUserId = null;
    saveSets(toSave, targetUid);
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => flushPendingSets());
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushPendingSets();
    });
  }
}

export function getActiveSetId(currentSets = null, userId = null) {
  const uid = getEffectiveUserId(userId);
  const key = getUserActiveSetKey(uid);
  const saved = localStorage.getItem(key);
  const sets = Array.isArray(currentSets) && currentSets.length > 0 ? currentSets : getSets(uid);
  if (saved) {
    if (saved === '__global_due__') return saved;
    if (Array.isArray(sets) && sets.some((s) => s.id === saved)) {
      return saved;
    }
  }
  return sets[0]?.id || (uid === 'guest' ? 'set-kokoro-trial' : (sets[0]?.id || null));
}

export function setActiveSetId(id, userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    const key = getUserActiveSetKey(uid);
    return safeSetItem(key, id);
  } catch (e) {
    console.error('Error saving active set id', e);
    return false;
  }
}

export const SPEED_OPTIONS = [
  { value: '-20%', label: '0.8x (Chậm)' },
  { value: '-10%', label: '0.9x' },
  { value: '0%', label: '1.0x (Chuẩn)' },
  { value: '+20%', label: '1.2x (Nhanh)' },
];

export const ALLOWED_SPEED_RATES = SPEED_OPTIONS.map((opt) => opt.value);

export function getAppSettings() {
  const isBrowser = typeof window !== 'undefined';
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY_SETTINGS) : null;
    const defaults = {
      speechVoice: 'en-GB-SoniaNeural',
      speechRate: '0%',
      speechKey: '',
      speechRegion: 'southeastasia',
      groqApiKey: '',
      groqModel: 'llama-3.3-70b-versatile',
      opencodeApiKey: '',
      opencodeModel: 'zen-default',
      autoPlayAudio: false,
      cardFrontSide: 'term', // 'term': Tiếng Anh trước, 'definition': Tiếng Việt trước
      examplePlacement: 'back_only', // 'back_only': Chỉ đặt ví dụ ở mặt sau, 'both': Đặt ví dụ ở cả mặt trước và mặt sau
      useLocalKokoroTTS: isBrowser,
      kokoroVoice: 'af_bella',
      kokoroEmotion: 'articulate',
    };
    const parsed = raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    if (!parsed.groqApiKey && parsed.opencodeApiKey) {
      parsed.groqApiKey = parsed.opencodeApiKey;
    }

    // Auto policy ngầm trong trình duyệt: Luôn kích hoạt offline TTS nếu chưa tắt tường minh (chỉ default khi undefined, tôn trọng explicit false)
    if (isBrowser && parsed.useLocalKokoroTTS === undefined) {
      parsed.useLocalKokoroTTS = true;
    }

    // Khóa duy nhất giọng Azure: mọi cấu hình cũ đều chuẩn hóa về en-GB-SoniaNeural
    if (parsed.speechVoice !== 'en-GB-SoniaNeural') {
      parsed.speechVoice = 'en-GB-SoniaNeural';
      try {
        safeSetItem(STORAGE_KEY_SETTINGS, parsed);
      } catch (_) {}
    }

    // Chuẩn hóa giọng Kokoro về 2 giọng chuẩn: af_bella (mặc định) và bf_emma
    if (!['af_bella', 'bf_emma'].includes(parsed.kokoroVoice)) {
      parsed.kokoroVoice = 'af_bella';
      try {
        safeSetItem(STORAGE_KEY_SETTINGS, parsed);
      } catch (_) {}
    }

    // Chuẩn hóa sắc thái cảm xúc Kokoro
    if (!['articulate', 'energetic', 'natural'].includes(parsed.kokoroEmotion)) {
      parsed.kokoroEmotion = 'articulate';
      try {
        safeSetItem(STORAGE_KEY_SETTINGS, parsed);
      } catch (_) {}
    }

    // Tốc độ mặc định 1.0x: chỉ chấp nhận giá trị nằm trong ALLOWED_SPEED_RATES
    if (!ALLOWED_SPEED_RATES.includes(parsed.speechRate)) {
      parsed.speechRate = '0%';
      try {
        safeSetItem(STORAGE_KEY_SETTINGS, parsed);
      } catch (_) {}
    }

    return parsed;
  } catch (e) {
    return {
      speechVoice: 'en-GB-SoniaNeural',
      speechRate: '0%',
      speechKey: '',
      speechRegion: 'southeastasia',
      groqApiKey: '',
      groqModel: 'llama-3.3-70b-versatile',
      opencodeApiKey: '',
      opencodeModel: 'zen-default',
      autoPlayAudio: false,
      cardFrontSide: 'term',
      useLocalKokoroTTS: isBrowser,
      kokoroVoice: 'af_bella',
      kokoroEmotion: 'articulate',
    };
  }
}

export function saveAppSettings(settings) {
  try {
    const toSave = {
      ...settings,
      speechVoice: 'en-GB-SoniaNeural',
    };
    return safeSetItem(STORAGE_KEY_SETTINGS, toSave);
  } catch (e) {
    console.error('Error saving settings to localStorage', e);
    return false;
  }
}

export function getActiveStudyMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_STUDY_MODE);
    if (['match', 'spelling', 'quiz', 'learn'].includes(saved)) {
      return saved;
    }
    return 'due';
  } catch (e) {
    return 'due';
  }
}

export function setActiveStudyMode(mode) {
  try {
    if (['due', 'learn', 'match', 'spelling', 'quiz'].includes(mode)) {
      return safeSetItem(STORAGE_KEY_STUDY_MODE, mode);
    }
    return false;
  } catch (e) {
    console.error('Error saving study mode', e);
    return false;
  }
}

export function getSetTestProgress(set) {
  if (!set || !Array.isArray(set.cards) || set.cards.length === 0) {
    return {
      testedCount: 0,
      masteredCount: 0,
      unmasteredCount: 0,
      totalCount: 0,
      state: 'untested',
    };
  }

  const cards = set.cards;
  const masteredCount = cards.filter((c) => c.testStatus === 'mastered').length;
  const unmasteredCount = cards.filter((c) => c.testStatus === 'learning').length;
  const testedCount = masteredCount + unmasteredCount;
  const totalCount = cards.length;

  let state = 'untested';
  if (testedCount === 0) {
    state = 'untested';
  } else if (testedCount < totalCount) {
    state = 'in_progress';
  } else {
    state = 'completed';
  }

  return {
    testedCount,
    masteredCount,
    unmasteredCount,
    totalCount,
    state,
  };
}

export function updateCardTestStatus(sets, setId, cardId, status) {
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const updatedCards = s.cards.map((c) =>
      c.id === cardId ? { ...c, testStatus: status } : c
    );
    return { ...s, cards: updatedCards };
  });
  scheduleSaveSets(updatedSets);
  return updatedSets;
}

export function resetSetTestStatus(sets, setId) {
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const updatedCards = s.cards.map((c) => ({
      ...c,
      testStatus: 'untested',
    }));
    return { ...s, cards: updatedCards };
  });
  scheduleSaveSets(updatedSets);
  return updatedSets;
}

export function updateCardSRS(sets, setId, cardId, srsData) {
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const updatedCards = s.cards.map((c) =>
      c.id === cardId ? { ...c, srs: srsData } : c
    );
    return { ...s, cards: updatedCards };
  });
  scheduleSaveSets(updatedSets);
  return updatedSets;
}

export function resetSetSRS(sets, setId, defaultTodayStr) {
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const today = defaultTodayStr || new Date().toISOString().split('T')[0];
    const updatedCards = s.cards.map((c) => ({
      ...c,
      srs: {
        interval: 0,
        repetition: 0,
        easeFactor: 2.5,
        dueDate: today,
        state: 'new',
      },
    }));
    return { ...s, cards: updatedCards };
  });
  scheduleSaveSets(updatedSets);
  return updatedSets;
}

export function getDeletedFolderIds(userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    const key = getUserDeletedFoldersKey(uid);
    const raw = localStorage.getItem(key);
    if (!raw) {
      migrateLegacyTombstones(uid);
      const migrated = localStorage.getItem(key);
      if (!migrated) return [];
      const parsedMigrated = JSON.parse(migrated);
      return Array.isArray(parsedMigrated) ? parsedMigrated : [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function addDeletedFolderId(folderId, userId = null) {
  if (!folderId) return;
  try {
    const uid = getEffectiveUserId(userId);
    const list = getDeletedFolderIds(uid);
    if (!list.includes(folderId)) {
      list.push(folderId);
      safeSetItem(getUserDeletedFoldersKey(uid), list);
    }
  } catch {}
}

export function unmarkDeletedFolderId(folderId, userId = null) {
  if (!folderId) return;
  try {
    const uid = getEffectiveUserId(userId);
    const list = getDeletedFolderIds(uid).filter((id) => id !== folderId);
    safeSetItem(getUserDeletedFoldersKey(uid), list);
  } catch {}
}

export function getDeletedSetIds(userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    const key = getUserDeletedSetsKey(uid);
    const raw = localStorage.getItem(key);
    if (!raw) {
      migrateLegacyTombstones(uid);
      const migrated = localStorage.getItem(key);
      if (!migrated) return [];
      const parsedMigrated = JSON.parse(migrated);
      return Array.isArray(parsedMigrated) ? parsedMigrated : [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

// Legacy tombstones were global before storage was partitioned by owner. Migrate
// them once to the owner active when this browser first sees the new schema so
// deleted demo sets/folders cannot silently reappear after an upgrade.
function migrateLegacyTombstones(uid) {
  if (typeof localStorage === 'undefined') return;
  try {
    // Legacy keys were global, so only migrate them for the account currently
    // authenticated in this browser. An explicit read for another owner must
    // never leak global tombstones across accounts.
    const activeUserRaw = localStorage.getItem('quizfast_user_v1');
    if (uid === 'guest' ? activeUserRaw : String(getEffectiveUserId()) !== String(uid)) return;
    const migrationKey = LEGACY_TOMBSTONE_MIGRATION_KEY(uid);
    if (localStorage.getItem(migrationKey) === 'true') return;
    const parseList = (key) => {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || 'null');
        return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
      } catch {
        return [];
      }
    };
    const legacySets = parseList(LEGACY_DELETED_SET_KEY);
    const legacyFolders = parseList(STORAGE_KEY_DELETED_FOLDERS);
    if (legacySets.length && !localStorage.getItem(getUserDeletedSetsKey(uid))) {
      safeSetItem(getUserDeletedSetsKey(uid), legacySets);
    }
    if (legacyFolders.length && !localStorage.getItem(getUserDeletedFoldersKey(uid))) {
      safeSetItem(getUserDeletedFoldersKey(uid), legacyFolders);
    }
    localStorage.setItem(migrationKey, 'true');
  } catch {}
}

export function addDeletedSetId(setId, userId = null) {
  if (!setId) return;
  try {
    const uid = getEffectiveUserId(userId);
    const list = getDeletedSetIds(uid);
    if (!list.includes(setId)) {
      list.push(setId);
      safeSetItem(getUserDeletedSetsKey(uid), list);
    }
  } catch {}
}

export function getFolders(userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    if (uid === 'guest') {
      const guestKey = getUserFoldersKey('guest');
      const raw = localStorage.getItem(guestKey);
      if (raw === null) {
        return [{
          id: 'folder-demo',
          name: 'Thư mục Mẫu',
          color: '#7282ff',
          setIds: DEFAULT_GUEST_SETS.map((s) => s.id),
          createdAt: new Date().toISOString(),
        }];
      }
      const parsed = json_safe_parse(raw);
      const folders = Array.isArray(parsed) ? parsed : [];
      const deletedIds = new Set(getDeletedFolderIds(uid));
      if (deletedIds.size > 0) {
        return folders.filter((f) => f && f.id && !deletedIds.has(f.id));
      }
      return folders;
    }

    const key = getUserFoldersKey(uid);
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = json_safe_parse(raw);
    const folders = Array.isArray(parsed) ? parsed : [];
    const deletedIds = new Set(getDeletedFolderIds(uid));
    if (deletedIds.size > 0) {
      return folders.filter((f) => f && f.id && !deletedIds.has(f.id));
    }
    return folders;
  } catch (e) {
    console.error('Error loading folders from localStorage', e);
    return [];
  }
}

export function saveFolders(folders, userId = null) {
  try {
    const uid = getEffectiveUserId(userId);
    const deletedIds = new Set(getDeletedFolderIds(uid));
    const cleanFolders = Array.isArray(folders)
      ? (deletedIds.size > 0 ? folders.filter((f) => f && f.id && !deletedIds.has(f.id)) : folders)
      : [];
    return safeSetItem(getUserFoldersKey(uid), cleanFolders);
  } catch (e) {
    console.error('Error saving folders to localStorage', e);
    return false;
  }
}

export function getRecentLearnedCards() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECENT_LEARNED);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Error loading recent learned cards from localStorage', e);
    return [];
  }
}

export function saveRecentLearnedCards(cards) {
  try {
    if (!Array.isArray(cards)) return false;
    const capped = cards.slice(0, 60);
    return safeSetItem(STORAGE_KEY_RECENT_LEARNED, capped);
  } catch (e) {
    console.error('Error saving recent learned cards to localStorage', e);
    return false;
  }
}

const SESSION_PROGRESS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày TTL

export const sessionProgressMemoryCache = new Map();
let sessionProgressWriteTimer = null;
let pendingSessionProgressWrites = false;

export function flushPendingSessionProgress() {
  if (!pendingSessionProgressWrites || typeof localStorage === 'undefined') return;
  if (sessionProgressWriteTimer) {
    clearTimeout(sessionProgressWriteTimer);
    sessionProgressWriteTimer = null;
  }
  pendingSessionProgressWrites = false;

  try {
    const raw = localStorage.getItem(STORAGE_KEY_SESSION_PROGRESS);
    let all = {};
    if (raw) {
      try {
        all = JSON.parse(raw) || {};
      } catch {
        all = {};
      }
    }

    for (const [k, p] of sessionProgressMemoryCache.entries()) {
      if (p === null) {
        delete all[k];
      } else {
        all[k] = p;
      }
    }

    try {
      localStorage.setItem(STORAGE_KEY_SESSION_PROGRESS, JSON.stringify(all));
    } catch (quotaErr) {
      console.warn('Quota exceeded saving session progress, pruning stale sets:', quotaErr);
      try {
        const entries = Object.entries(all).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
        const pruned = Object.fromEntries(entries.slice(0, 5));
        localStorage.setItem(STORAGE_KEY_SESSION_PROGRESS, JSON.stringify(pruned));
      } catch {
        try {
          localStorage.removeItem(STORAGE_KEY_SESSION_PROGRESS);
        } catch {}
      }
    }
  } catch (e) {
    console.error('Error flushing session progress', e);
  }
}

// Auto-flush on visibilitychange (hidden state) and pagehide
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('visibilitychange', () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flushPendingSessionProgress();
    }
  });
  window.addEventListener('pagehide', () => {
    flushPendingSessionProgress();
  });
}

export function getSessionProgress(setId) {
  if (!setId || (typeof setId !== 'string' && typeof setId !== 'number') || typeof localStorage === 'undefined') return null;
  const key = String(setId).trim();
  if (!key) return null;

  // 1. Kiểm tra RAM cache trước
  if (sessionProgressMemoryCache.has(key)) {
    const cached = sessionProgressMemoryCache.get(key);
    if (!cached || typeof cached !== 'object') return null;
    const age = Date.now() - (cached.updatedAt || 0);
    if (age > SESSION_PROGRESS_MAX_AGE_MS) {
      sessionProgressMemoryCache.delete(key);
      clearSessionProgress(key);
      return null;
    }
    return JSON.parse(JSON.stringify(cached));
  }

  // 2. Nếu RAM chưa có, đọc từ localStorage
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SESSION_PROGRESS);
    if (!raw) return null;
    let all = null;
    try {
      all = JSON.parse(raw);
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY_SESSION_PROGRESS);
      } catch {}
      return null;
    }
    if (!all || typeof all !== 'object') return null;
    const progress = all[key];
    if (!progress || typeof progress !== 'object') return null;
    if (!Array.isArray(progress.remainingCardIds)) return null;
    const sanitizedRemaining = [...new Set(progress.remainingCardIds
      .filter((id) => id !== null && id !== undefined && String(id).trim().length > 0)
      .map((id) => String(id).trim()))];
    if (sanitizedRemaining.length === 0) return null;
    progress.remainingCardIds = sanitizedRemaining;
    if (!Array.isArray(progress.forgottenCardIds)) progress.forgottenCardIds = [];
    if (!progress.masteryFlagsById || typeof progress.masteryFlagsById !== 'object') progress.masteryFlagsById = {};

    // Cho phép học tiếp qua nửa đêm, chỉ tự động dọn dẹp nếu phiên quá 7 ngày không động tới
    const age = Date.now() - (progress.updatedAt || 0);
    if (age > SESSION_PROGRESS_MAX_AGE_MS) {
      delete all[key];
      try {
        localStorage.setItem(STORAGE_KEY_SESSION_PROGRESS, JSON.stringify(all));
      } catch {}
      return null;
    }

    sessionProgressMemoryCache.set(key, progress);
    return JSON.parse(JSON.stringify(progress));
  } catch (e) {
    console.error('Error getting session progress', e);
    return null;
  }
}

export function saveSessionProgress(setId, options = {}) {
  if (!setId || (typeof setId !== 'string' && typeof setId !== 'number') || typeof localStorage === 'undefined') return;
  const key = String(setId).trim();
  if (!key) return;
  const {
    remainingCardIds = [],
    studiedCardIds = [],
    forgottenCardIds = [],
    masteryFlagsById = {},
    scope = 'all',
    date = null,
  } = options || {};
  try {
    const todayStr = new Date().toISOString().split('T')[0];
    const today = (typeof date === 'string' && date.trim()) ? date.trim() : todayStr;
    const isExplicitPastDate = Boolean(typeof date === 'string' && date.trim() && date.trim() < todayStr);
    let pastTimestamp = Date.now();
    if (isExplicitPastDate) {
      const parsedTime = new Date(date).getTime();
      if (!Number.isNaN(parsedTime)) {
        pastTimestamp = parsedTime;
      }
    }
    const cleanRemaining = Array.isArray(remainingCardIds)
      ? remainingCardIds
          .filter((id) => id !== null && id !== undefined && String(id).trim().length > 0)
          .map((id) => String(id).trim())
      : [];
    const cleanStudied = Array.isArray(studiedCardIds)
      ? studiedCardIds
          .filter((id) => id !== null && id !== undefined && String(id).trim().length > 0)
          .map((id) => String(id).trim())
      : [];
    const cleanForgotten = Array.isArray(forgottenCardIds)
      ? forgottenCardIds
          .filter((id) => id !== null && id !== undefined && String(id).trim().length > 0)
          .map((id) => String(id).trim())
      : [];
    const cleanMastery = (masteryFlagsById && typeof masteryFlagsById === 'object')
      ? masteryFlagsById
      : {};

    const progressData = {
      remainingCardIds: cleanRemaining,
      studiedCardIds: cleanStudied,
      forgottenCardIds: cleanForgotten,
      masteryFlagsById: cleanMastery,
      scope,
      date: today,
      updatedAt: pastTimestamp,
    };

    sessionProgressMemoryCache.set(key, progressData);
    pendingSessionProgressWrites = true;

    if (sessionProgressWriteTimer) {
      clearTimeout(sessionProgressWriteTimer);
    }
    sessionProgressWriteTimer = setTimeout(() => {
      flushPendingSessionProgress();
    }, 150);
  } catch (e) {
    console.error('Error saving session progress', e);
  }
}

export function clearSessionProgress(setId) {
  if (!setId || (typeof setId !== 'string' && typeof setId !== 'number') || typeof localStorage === 'undefined') return;
  const key = String(setId).trim();
  if (!key) return;
  sessionProgressMemoryCache.delete(key);
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SESSION_PROGRESS);
    if (!raw) return;
    let all = null;
    try {
      all = JSON.parse(raw);
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY_SESSION_PROGRESS);
      } catch {}
      return;
    }
    if (all && all[key]) {
      delete all[key];
      try {
        localStorage.setItem(STORAGE_KEY_SESSION_PROGRESS, JSON.stringify(all));
      } catch {}
    }
  } catch (e) {
    console.error('Error clearing session progress', e);
  }
}



function resolveSpellingProgressKey(setId) {
  if (!setId || (typeof setId !== 'string' && typeof setId !== 'number')) return '';
  const cleanSetId = String(setId).trim();
  if (!cleanSetId) return '';
  let uid = 'guest';
  try {
    if (typeof localStorage !== 'undefined') {
      const rawUser = localStorage.getItem('quizfast_user_v1');
      if (rawUser) {
        const user = JSON.parse(rawUser);
        if (user && (user.id || user.username)) {
          uid = String(user.id || user.username).trim();
        }
      }
    }
  } catch {}
  return `${uid}:${cleanSetId}`;
}

export function getSpellingProgress(setId) {
  if (typeof localStorage === 'undefined') return null;
  const compositeKey = resolveSpellingProgressKey(setId);
  if (!compositeKey) return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SPELLING_PROGRESS);
    if (!raw) return null;
    let all = null;
    try {
      all = JSON.parse(raw);
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY_SPELLING_PROGRESS);
      } catch {}
      return null;
    }
    if (!all || typeof all !== 'object') return null;
    const progress = all[compositeKey];
    if (!progress || typeof progress !== 'object') return null;
    if (!Array.isArray(progress.queueCardIds) || progress.queueCardIds.length === 0) return null;
    const age = Date.now() - (progress.updatedAt || 0);
    if (age > SESSION_PROGRESS_MAX_AGE_MS) {
      delete all[compositeKey];
      try {
        localStorage.setItem(STORAGE_KEY_SPELLING_PROGRESS, JSON.stringify(all));
      } catch {}
      return null;
    }
    return {
      queueCardIds: progress.queueCardIds.map((id) => String(id).trim()).filter(Boolean),
      currentIndex: Math.max(0, Number(progress.currentIndex) || 0),
      initialTotal: Math.max(1, Number(progress.initialTotal) || progress.queueCardIds.length),
      firstTryCorrectCount: Math.max(0, Number(progress.firstTryCorrectCount) || 0),
      attemptedFirstTimeIds: Array.isArray(progress.attemptedFirstTimeIds)
        ? progress.attemptedFirstTimeIds.map((id) => String(id).trim()).filter(Boolean)
        : [],
      updatedAt: progress.updatedAt || Date.now(),
    };
  } catch (e) {
    console.error('Error getting spelling progress', e);
    return null;
  }
}

export function saveSpellingProgress(setId, options = {}) {
  if (typeof localStorage === 'undefined') return;
  const compositeKey = resolveSpellingProgressKey(setId);
  if (!compositeKey) return;
  const {
    queueCardIds = [],
    currentIndex = 0,
    initialTotal = 0,
    firstTryCorrectCount = 0,
    attemptedFirstTimeIds = [],
  } = options || {};
  try {
    const cleanQueue = Array.isArray(queueCardIds)
      ? queueCardIds.filter((id) => id !== null && id !== undefined && String(id).trim() !== '').map((id) => String(id).trim())
      : [];
    if (cleanQueue.length === 0) return;
    const cleanAttempted = Array.isArray(attemptedFirstTimeIds)
      ? [...new Set(attemptedFirstTimeIds.filter((id) => id !== null && id !== undefined && String(id).trim() !== '').map((id) => String(id).trim()))]
      : [];

    let all = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SPELLING_PROGRESS);
      if (raw) all = JSON.parse(raw) || {};
    } catch {
      all = {};
    }
    all[compositeKey] = {
      queueCardIds: cleanQueue,
      currentIndex: Math.max(0, Number(currentIndex) || 0),
      initialTotal: Math.max(1, Number(initialTotal) || cleanQueue.length),
      firstTryCorrectCount: Math.max(0, Number(firstTryCorrectCount) || 0),
      attemptedFirstTimeIds: cleanAttempted,
      updatedAt: Date.now(),
    };
    safeSetItem(STORAGE_KEY_SPELLING_PROGRESS, all);
  } catch (e) {
    console.error('Error saving spelling progress', e);
  }
}

export function clearSpellingProgress(setId) {
  if (typeof localStorage === 'undefined') return;
  const compositeKey = resolveSpellingProgressKey(setId);
  if (!compositeKey) return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SPELLING_PROGRESS);
    if (!raw) return;
    let all = null;
    try {
      all = JSON.parse(raw);
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY_SPELLING_PROGRESS);
      } catch {}
      return;
    }
    if (all && all[compositeKey]) {
      delete all[compositeKey];
      safeSetItem(STORAGE_KEY_SPELLING_PROGRESS, all);
    }
  } catch (e) {
    console.error('Error clearing spelling progress', e);
  }
}
