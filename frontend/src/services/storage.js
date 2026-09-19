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

export const DEFAULT_INITIAL_SETS = [
  {
    "id": "set-1789037365856",
    "title": "BT18",
    "description": "Nhập từ link Quizlet (30 từ)",
    "createdAt": "2026-09-10T10:49:25.856Z",
    "cards": [
      {
        "id": "c-1789037365856-0",
        "term": "adapt (v)\nThis movie was adapted from a famous novel.",
        "definition": "chuyển thể",
        "ipa": "/əˈdæpt/",
        "example": "",
        "example_vi": "",
        "isStarred": false,
        "testStatus": "learning"
      },
      {
        "id": "c-1789037365856-1",
        "term": "amusement (n)\nThe children watched the clown with great amusement.",
        "definition": "sự tiêu khiển, giải trí",
        "ipa": "/əmˈjuzmənt/",
        "example": "",
        "example_vi": "",
        "isStarred": false,
        "testStatus": "learning"
      },
      {
        "id": "c-1789037365856-2",
        "term": "be inclined to do something\nShe is inclined to believe his excuses.",
        "definition": "nghiêng về, thiên về làm gì đó (dù không chắc chắn lắm)",
        "ipa": "/bi ˌɪnˈklaɪnd tɪ du ˈsəmθɪŋ/",
        "example": "",
        "example_vi": "",
        "isStarred": false,
        "testStatus": "learning"
      },
      {
        "id": "c-1789037365856-3",
        "term": "be named after something/somebody\nThe school was named after a famous writer.",
        "definition": "được đặt tên theo thứ gì đó/ai đó",
        "ipa": "/bi neɪmd ˈæftər ˈsəmθɪŋ ˈsəmˌbɑdi/",
        "example": "",
        "example_vi": "",
        "isStarred": false,
        "testStatus": "learning"
      },
      {
        "id": "c-1789037365856-4",
        "term": "be supposed to do something\nYou are supposed to finish your homework before class.",
        "definition": "đáng lẽ phải làm gì, được cho là phải làm gì",
        "ipa": "/bi səˈpoʊzd tɪ du ˈsəmθɪŋ/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-5",
        "term": "campaigning (n)\nHis campaigning for animal rights attracted many supporters.",
        "definition": "vận động",
        "ipa": "/kæmˈpeɪnɪŋ/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-6",
        "term": "company (n)\nHe joined a company of actors and traveled across the country.",
        "definition": "đoàn (diễn viên, ca sỹ, vũ công)",
        "ipa": "/ˈkəmpəˌni/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-7",
        "term": "cover (v)\nThe book covers many topics about history.",
        "definition": "nói đến, bao gồm",
        "ipa": "/ˈkəvər/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-8",
        "term": "debtor (n)\nThe debtor must pay back the money within a month.",
        "definition": "con nợ",
        "ipa": "/ˈdɛtər/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-9",
        "term": "draw on something (phrasal v)\nShe drew on her experience to solve the problem.",
        "definition": "dùng thông tin/kinh nghiệm/kiến thức từ thứ gì đó",
        "ipa": "/drɔ ɔn ˈsəmθɪŋ/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-10",
        "term": "fall asleep (v)\nI fell asleep while watching TV.",
        "definition": "ngủ thiếp đi",
        "ipa": "/fɔl əsˈlip/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-11",
        "term": "find out (v)\nI found out the truth about the accident.",
        "definition": "tìm hiểu ra",
        "ipa": "/faɪnd aʊt/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-12",
        "term": "for the moment\nLet's stay here for the moment and decide later.",
        "definition": "lúc này, một lát, tạm thời",
        "ipa": "/fər ðə ˈmoʊmənt/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-13",
        "term": "fortune (n)\nHe made a fortune from his business.",
        "definition": "gia tài",
        "ipa": "/ˈfɔrʧən/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-14",
        "term": "guardian (n)\nHer uncle is her legal guardian.",
        "definition": "người giám hộ",
        "ipa": "/ˈgɑrdiən/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-15",
        "term": "heroine (n)\nThe heroine of the story is a brave young girl.",
        "definition": "nhân vật nữ chính",
        "ipa": "/ˈhɛroʊən/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-16",
        "term": "household (n)\nThere are four people in my household.",
        "definition": "gia đình, hộ",
        "ipa": "/ˈhaʊsˌhoʊld/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-17",
        "term": "inherit (v)\nHe inherited a house from his grandfather.",
        "definition": "thừa hưởng",
        "ipa": "/ˌɪnˈhɛrət/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-18",
        "term": "lead-in (n)\nThe teacher gave a short lead-in before starting the lesson.",
        "definition": "phần dẫn dắt",
        "ipa": "/lɛd ɪn/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-19",
        "term": "medical condition (n)\nHe has a serious medical condition.",
        "definition": "tình trạng y tế, tình trạng sức khỏe",
        "ipa": "/ˈmɛdɪkəl kənˈdɪʃən/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-20",
        "term": "nor\nEmma doesn't like parties, nor does she enjoy crowds.",
        "definition": "cũng không",
        "ipa": "/nɔr/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-21",
        "term": "presumably (adv)\nPresumably, he will come to the meeting.",
        "definition": "có lẽ",
        "ipa": "/prɪˈzuməbli/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-22",
        "term": "publicise (v)\nThey publicised the event on social media.",
        "definition": "công bố",
        "ipa": "/ˈpəblɪˌsaɪz/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-23",
        "term": "put somebody in charge of something\nThey put John in charge of the project.",
        "definition": "giao cho ai đó phụ trách thứ gì đó",
        "ipa": "/pʊt ˈsəmˌbɑdi ɪn ʧɑrʤ əv ˈsəmθɪŋ/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-24",
        "term": "quotation (n)\nShe included a quotation from Shakespeare in her essay.",
        "definition": "trích dẫn",
        "ipa": "/kwoʊˈteɪʃən/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-25",
        "term": "reform (n)\nThe government introduced new education reforms.",
        "definition": "sự cải cách",
        "ipa": "/rɪˈfɔrm/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-26",
        "term": "satire (n)\nThe book is a satire about politics.",
        "definition": "sự châm biếm",
        "ipa": "/ˈsæˌtaɪər/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-27",
        "term": "selfishness (n)\nHis selfishness made him lose many friends.",
        "definition": "sự ích kỉ",
        "ipa": "/ˈsɛlfɪʃnəs/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-28",
        "term": "straight away\nCall me straight away if you need help.",
        "definition": "ngay lập tức",
        "ipa": "/streɪt əˈweɪ/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      },
      {
        "id": "c-1789037365856-29",
        "term": "touring (adj - đứng trước n)\nThe touring musicians will perform in five cities.",
        "definition": "đang lưu diễn",
        "ipa": "/ˈtʊrɪŋ/",
        "example": "",
        "example_vi": "",
        "isStarred": false
      }
    ]
  },
  {
    "id": "set-default-1",
    "title": "Quizlet Essential Academic & IELTS Vocabulary",
    "description": "Bộ từ vựng học thuật đỉnh cao kèm phát âm chuẩn giọng Jenny",
    "createdAt": "2026-09-10T10:00:00.000Z",
    "cards": [
      {
        "id": "c-1",
        "term": "serendipity",
        "ipa": "/ˌser.ənˈdɪp.ə.ti/",
        "definition": "sự may mắn tình cờ tìm thấy điều thú vị hay giá trị",
        "example": "Finding this cozy coffee shop was pure serendipity.",
        "example_vi": "Tìm thấy quán cà phê ấm cúng này đúng là một sự may mắn tình cờ.",
        "isStarred": true,
        "testStatus": "untested"
      },
      {
        "id": "c-2",
        "term": "ubiquitous",
        "ipa": "/juːˈbɪk.wɪ.təs/",
        "definition": "phổ biến, có mặt ở khắp mọi nơi",
        "example": "Smartphones have become ubiquitous in modern society.",
        "example_vi": "Điện thoại thông minh đã trở nên phổ biến ở khắp mọi nơi trong xã hội hiện đại.",
        "isStarred": false,
        "testStatus": "untested"
      },
      {
        "id": "c-3",
        "term": "ephemeral",
        "ipa": "/ɪˈfem.ər.əl/",
        "definition": "phù du, ngắn ngủi, chỉ tồn tại trong thoáng chốc",
        "example": "Fame in the internet age can be remarkably ephemeral.",
        "example_vi": "Sự nổi tiếng trong thời đại internet có thể trôi qua một cách chóng vánh.",
        "isStarred": false,
        "testStatus": "untested"
      },
      {
        "id": "c-4",
        "term": "perseverance",
        "ipa": "/ˌpɜː.sɪˈvɪə.rəns/",
        "definition": "sự kiên trì, bền bỉ vượt qua gian khó",
        "example": "Her perseverance ultimately led to her breakthrough research.",
        "example_vi": "Sự kiên trì của cô ấy cuối cùng đã dẫn tới nghiên cứu mang tính đột phá.",
        "isStarred": true,
        "testStatus": "untested"
      },
      {
        "id": "c-5",
        "term": "meticulous",
        "ipa": "/məˈtɪk.jə.ləs/",
        "definition": "tỉ mỉ, cẩn thận, chu đáo từng chi tiết",
        "example": "He paid meticulous attention to every single detail in the design.",
        "example_vi": "Anh ấy chú ý tỉ mỉ đến từng chi tiết trong bản thiết kế.",
        "isStarred": false,
        "testStatus": "untested"
      },
      {
        "id": "c-6",
        "term": "resilience",
        "ipa": "/rɪˈzɪl.jəns/",
        "definition": "khả năng phục hồi, sự kiên cường sau nghịch cảnh",
        "example": "The team showed remarkable resilience after the setback.",
        "example_vi": "Cả đội đã thể hiện sự kiên cường phi thường sau thất bại ban đầu.",
        "isStarred": false,
        "testStatus": "untested"
      }
    ]
  }
];

export function getSets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETS);
    if (!raw) {
      saveSets(DEFAULT_INITIAL_SETS);
      return DEFAULT_INITIAL_SETS;
    }
    const parsed = json_safe_parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      saveSets(DEFAULT_INITIAL_SETS);
      return DEFAULT_INITIAL_SETS;
    }

    // Ensure initial BT18 set has IPA populated
    let hasUpdates = false;
    const migrated = parsed.map((s) => {
      if (s.id !== 'set-1789037365856' || !Array.isArray(s.cards)) return s;
      const newCards = s.cards.map((c) => {
        if ((!c.ipa || c.ipa.trim() === '') && BT18_IPA_MAP[c.term]) {
          hasUpdates = true;
          return { ...c, ipa: BT18_IPA_MAP[c.term] };
        }
        return c;
      });
      return { ...s, cards: newCards };
    });

    if (hasUpdates) {
      saveSets(migrated);
      return migrated;
    }
    return parsed;
  } catch (e) {
    console.error('Error loading sets from localStorage', e);
    return DEFAULT_INITIAL_SETS;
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
      opencodeApiKey: '',
      opencodeModel: 'zen-default',
      autoPlayAudio: false,
      cardFrontSide: 'term', // 'term': Tiếng Anh trước, 'definition': Tiếng Việt trước
    };
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
  } catch (e) {
    return {
      speechVoice: 'en-GB-SoniaNeural',
      speechRate: '0%',
      speechKey: '',
      speechRegion: 'southeastasia',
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
