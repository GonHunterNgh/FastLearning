const STORAGE_KEY_SETS = 'quizlet_jenny_sets_v1';
const STORAGE_KEY_ACTIVE = 'quizlet_jenny_active_set_id_v1';
const STORAGE_KEY_SETTINGS = 'quizlet_jenny_settings_v1';
const STORAGE_KEY_STUDY_MODE = 'quizlet_study_mode_v1';
const STORAGE_KEY_FOLDERS = 'quizlet_folders_v1';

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

export const DEFAULT_GUEST_SETS = [
  {
    id: "set-guest-trial",
    title: "Trải nghiệm nhanh (Demo 6 từ)",
    description: "Bộ từ mẫu cơ bản dành cho khách trải nghiệm tính năng phát âm và thẻ lật.",
    createdAt: "2026-09-20T10:00:00.000Z",
    cards: [
      {
        id: "c-guest-1",
        term: "explore (v)",
        ipa: "/ɪkˈsplɔːr/",
        definition: "khám phá, thám hiểm",
        example: "They set out to explore the unknown regions of the world.",
        example_vi: "Họ lên đường khám phá những vùng đất chưa từng được biết đến.",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-guest-2",
        term: "knowledge (n)",
        ipa: "/ˈnɑː.lɪdʒ/",
        definition: "tri thức, kiến thức sâu rộng",
        example: "Knowledge is the key to unlocking true potential.",
        example_vi: "Tri thức là chìa khóa mở ra tiềm năng thực sự.",
        isStarred: true,
        testStatus: "untested"
      },
      {
        id: "c-guest-3",
        term: "passion (n)",
        ipa: "/ˈpæʃ.ən/",
        definition: "niềm đam mê, lòng nhiệt huyết",
        example: "She pursued her lifelong passion for photography.",
        example_vi: "Cô ấy theo đuổi niềm đam mê nhiếp ảnh cả đời của mình.",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-guest-4",
        term: "resilient (adj)",
        ipa: "/rɪˈzɪl.jənt/",
        definition: "kiên cường, phục hồi nhanh",
        example: "A resilient attitude helps overcome any challenge.",
        example_vi: "Thái độ kiên cường giúp vượt qua mọi thử thách.",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-guest-5",
        term: "success (n)",
        ipa: "/səkˈses/",
        definition: "sự thành công, thành quả",
        example: "Hard work is the most dependable path to success.",
        example_vi: "Chăm chỉ là con đường đáng tin cậy nhất dẫn tới thành công.",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-guest-6",
        term: "future (n)",
        ipa: "/ˈfjuː.tʃər/",
        definition: "tương lai tươi sáng",
        example: "The future belongs to those who believe in the beauty of their dreams.",
        example_vi: "Tương lai thuộc về những người tin vào vẻ đẹp của ước mơ.",
        isStarred: false,
        testStatus: "untested"
      }
    ]
  },
  {
    id: "set-no-example-demo",
    title: "IELTS Core (Chưa có ví dụ - Thực hành Edit)",
    description: "Bộ từ vựng IELTS chọn lọc chưa có câu ví dụ, dùng để thực hành chỉnh sửa thẻ, thay đổi loại từ, bổ sung ví dụ và xoá từ.",
    createdAt: "2026-09-23T00:00:00.000Z",
    cards: [
      {
        id: "c-noex-1",
        term: "elaborate (v)",
        ipa: "/ɪˈlæb.ə.reɪt/",
        definition: "giải thích chi tiết, nói thêm",
        example: "",
        example_vi: "",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-noex-2",
        term: "ambiguous (adj)",
        ipa: "/æmˈbɪɡ.ju.əs/",
        definition: "mơ hồ, nước đôi, có thể hiểu theo nhiều cách",
        example: "",
        example_vi: "",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-noex-3",
        term: "advocate (n)",
        ipa: "/ˈæd.və.kət/",
        definition: "người ủng hộ, người chủ trương",
        example: "",
        example_vi: "",
        isStarred: true,
        testStatus: "untested"
      },
      {
        id: "c-noex-4",
        term: "scrutinize (v)",
        ipa: "/ˈskruː.tɪ.naɪz/",
        definition: "xem xét kỹ lưỡng, soi xét cẩn thận",
        example: "",
        example_vi: "",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-noex-5",
        term: "subtle (adj)",
        ipa: "/ˈsʌt.əl/",
        definition: "tinh tế, khó nhận biết, tế nhị",
        example: "",
        example_vi: "",
        isStarred: false,
        testStatus: "untested"
      },
      {
        id: "c-noex-6",
        term: "deteriorate (v)",
        ipa: "/dɪˈtɪr.i.ə.reɪt/",
        definition: "xấu đi, suy giảm chất lượng",
        example: "",
        example_vi: "",
        isStarred: false,
        testStatus: "untested"
      }
    ]
  }
];

export const DEFAULT_INITIAL_SETS = DEFAULT_GUEST_SETS;

export function getSets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETS);
    if (!raw) {
      saveSets(DEFAULT_GUEST_SETS);
      return DEFAULT_GUEST_SETS;
    }
    const parsed = json_safe_parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      saveSets(DEFAULT_GUEST_SETS);
      return DEFAULT_GUEST_SETS;
    }

    // Clean up legacy admin/IELTS sets if user is guest (not logged in)
    const token = localStorage.getItem('fastlearning_token');
    const hasLegacyAdminSets = parsed.some(
      (s) => s.id === 'set-1789037365856' || s.id === 'set-sample-advanced'
    );
    if (hasLegacyAdminSets && !token) {
      saveSets(DEFAULT_GUEST_SETS);
      return DEFAULT_GUEST_SETS;
    }

    // Ensure the new practice set without examples is present
    const hasNoEx = parsed.some((s) => s.id === 'set-no-example-demo');
    if (!hasNoEx) {
      const demoSet = DEFAULT_GUEST_SETS.find((s) => s.id === 'set-no-example-demo');
      if (demoSet) {
        parsed.push(demoSet);
        saveSets(parsed);
      }
    }

    return parsed;
  } catch (e) {
    console.error('Error loading sets from localStorage', e);
    return DEFAULT_GUEST_SETS;
  }
}

function json_safe_parse(str) {
  try {
    return JSON.parse(str);
  } catch (e) {
    return null;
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
  return sets[0]?.id || 'set-1789037365856';
}

export function setActiveSetId(id) {
  localStorage.setItem(STORAGE_KEY_ACTIVE, id);
}

export function getAppSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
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
    };
    const parsed = raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    if (!parsed.groqApiKey && parsed.opencodeApiKey) {
      parsed.groqApiKey = parsed.opencodeApiKey;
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
    };
  }
}

export function saveAppSettings(settings) {
  localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
}

export function getActiveStudyMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_STUDY_MODE);
    if (['test', 'srs', 'match', 'spelling'].includes(saved)) {
      return saved;
    }
    return 'learn';
  } catch (e) {
    return 'learn';
  }
}

export function setActiveStudyMode(mode) {
  try {
    if (['learn', 'test', 'srs', 'match', 'spelling'].includes(mode)) {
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

export function updateCardSRS(sets, setId, cardId, srsData) {
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const updatedCards = s.cards.map((c) =>
      c.id === cardId ? { ...c, srs: srsData } : c
    );
    return { ...s, cards: updatedCards };
  });
  saveSets(updatedSets);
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
  saveSets(updatedSets);
  return updatedSets;
}

export function getFolders() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_FOLDERS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Error loading folders from localStorage', e);
    return [];
  }
}

export function saveFolders(folders) {
  try {
    localStorage.setItem(STORAGE_KEY_FOLDERS, JSON.stringify(folders));
  } catch (e) {
    console.error('Error saving folders to localStorage', e);
  }
}
