const STORAGE_KEY_SETS = 'quizlet_jenny_sets_v1';
const STORAGE_KEY_ACTIVE = 'quizlet_jenny_active_set_id_v1';
const STORAGE_KEY_SETTINGS = 'quizlet_jenny_settings_v1';
const STORAGE_KEY_STUDY_MODE = 'quizlet_study_mode_v1';

export const DEFAULT_INITIAL_SETS = [
  {
    id: 'set-default-1',
    title: 'Quizlet Essential Academic & IELTS Vocabulary',
    description: 'Bộ từ vựng học thuật đỉnh cao kèm phát âm chuẩn giọng Jenny',
    createdAt: new Date().toISOString(),
    cards: [
      {
        id: 'c-1',
        term: 'serendipity',
        ipa: '/ˌser.ənˈdɪp.ə.ti/',
        definition: 'sự may mắn tình cờ tìm thấy điều thú vị hay giá trị',
        example: 'Finding this cozy coffee shop was pure serendipity.',
        example_vi: 'Tìm thấy quán cà phê ấm cúng này đúng là một sự may mắn tình cờ.',
        isStarred: true,
        testStatus: 'untested',
      },
      {
        id: 'c-2',
        term: 'ubiquitous',
        ipa: '/juːˈbɪk.wɪ.təs/',
        definition: 'phổ biến, có mặt ở khắp mọi nơi',
        example: 'Smartphones have become ubiquitous in modern society.',
        example_vi: 'Điện thoại thông minh đã trở nên phổ biến ở khắp mọi nơi trong xã hội hiện đại.',
        isStarred: false,
        testStatus: 'untested',
      },
      {
        id: 'c-3',
        term: 'ephemeral',
        ipa: '/ɪˈfem.ər.əl/',
        definition: 'phù du, ngắn ngủi, chỉ tồn tại trong thoáng chốc',
        example: 'Fame in the internet age can be remarkably ephemeral.',
        example_vi: 'Sự nổi tiếng trong thời đại internet có thể trôi qua một cách chóng vánh.',
        isStarred: false,
        testStatus: 'untested',
      },
      {
        id: 'c-4',
        term: 'perseverance',
        ipa: '/ˌpɜː.sɪˈvɪə.rəns/',
        definition: 'sự kiên trì, bền bỉ vượt qua gian khó',
        example: 'Her perseverance ultimately led to her breakthrough research.',
        example_vi: 'Sự kiên trì của cô ấy cuối cùng đã dẫn tới nghiên cứu mang tính đột phá.',
        isStarred: true,
        testStatus: 'untested',
      },
      {
        id: 'c-5',
        term: 'meticulous',
        ipa: '/məˈtɪk.jə.ləs/',
        definition: 'tỉ mỉ, cẩn thận, chu đáo từng chi tiết',
        example: 'He paid meticulous attention to every single detail in the design.',
        example_vi: 'Anh ấy chú ý tỉ mỉ đến từng chi tiết trong bản thiết kế.',
        isStarred: false,
        testStatus: 'untested',
      },
      {
        id: 'c-6',
        term: 'resilience',
        ipa: '/rɪˈzɪl.jəns/',
        definition: 'khả năng phục hồi, sự kiên cường sau nghịch cảnh',
        example: 'The team showed remarkable resilience after the setback.',
        example_vi: 'Cả đội đã thể hiện sự kiên cường phi thường sau thất bại ban đầu.',
        isStarred: false,
        testStatus: 'untested',
      },
    ],
  },
];

export function getSets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETS);
    if (!raw) {
      saveSets(DEFAULT_INITIAL_SETS);
      return DEFAULT_INITIAL_SETS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_INITIAL_SETS;
  } catch (e) {
    console.error('Error loading sets from localStorage', e);
    return DEFAULT_INITIAL_SETS;
  }
}

export function saveSets(sets) {
  try {
    localStorage.setItem(STORAGE_KEY_SETS, JSON.stringify(sets));
  } catch (e) {
    console.error('Error saving sets to localStorage', e);
  }
}

export function getActiveSetId() {
  const saved = localStorage.getItem(STORAGE_KEY_ACTIVE);
  if (saved) return saved;
  const sets = getSets();
  return sets[0]?.id || 'set-default-1';
}

export function setActiveSetId(id) {
  localStorage.setItem(STORAGE_KEY_ACTIVE, id);
}

export function getAppSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    const defaults = {
      speechVoice: 'en-US-Nova:DragonHDLatestNeural',
      speechRate: '0%',
      speechKey: '',
      speechRegion: 'southeastasia',
      opencodeApiKey: '',
      opencodeModel: 'zen-default',
      autoPlayAudio: false,
    };
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
  } catch (e) {
    return {
      speechVoice: 'en-US-JennyNeural',
      speechRate: '0%',
      speechKey: '',
      speechRegion: 'southeastasia',
      opencodeApiKey: '',
      opencodeModel: 'zen-default',
      autoPlayAudio: false,
    };
  }
}

export function saveAppSettings(settings) {
  localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
}

export function getActiveStudyMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_STUDY_MODE);
    if (saved && ['learn', 'test', 'flashcards'].includes(saved)) {
      return saved;
    }
    return 'learn';
  } catch (e) {
    return 'learn';
  }
}

export function setActiveStudyMode(mode) {
  try {
    if (['learn', 'test', 'flashcards'].includes(mode)) {
      localStorage.setItem(STORAGE_KEY_STUDY_MODE, mode);
    }
  } catch (e) {
    console.error('Error saving study mode', e);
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
    state = 'untested'; // TH1: Chưa học
  } else if (testedCount < totalCount) {
    state = 'in_progress'; // TH2: Học dở
  } else {
    state = 'completed'; // TH3: Đã học hết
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
  saveSets(updatedSets);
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
  saveSets(updatedSets);
  return updatedSets;
}

export function getUnmasteredCards(set) {
  if (!set || !Array.isArray(set.cards)) return [];
  return set.cards.filter((c) => c.testStatus === 'learning');
}
