/**
 * Viseme Engine & Pronunciation Assessment Client
 * - Covers all CMU39 viseme codes with visual articulatory mouth/lip/tongue posture parameters
 *   and Vietnamese coaching cues.
 * - Integrates with POST /api/pronunciation/assess and seamlessly falls back to a deterministic
 *   client-side phoneme/viseme aligner when offline or backend returns non-200.
 */

import { authHeaders } from './api.js';

export const CMU39_VISEMES = {
  P: { group: 'bilabial', labelVi: 'Khép chặt hai môi, bật hơi nhẹ', jawOpen: 0.04, lipWidth: 0.92, lipRound: 0.1, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: false },
  B: { group: 'bilabial', labelVi: 'Khép hai môi, bật hơi có rung thanh quản', jawOpen: 0.06, lipWidth: 0.92, lipRound: 0.1, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: true },
  M: { group: 'bilabial', labelVi: 'Khép nhẹ hai môi, đẩy hơi qua mũi', jawOpen: 0.04, lipWidth: 0.96, lipRound: 0.05, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: true },
  F: { group: 'labiodental', labelVi: 'Răng trên chạm nhẹ môi dưới, thổi hơi', jawOpen: 0.16, lipWidth: 0.95, lipRound: 0.08, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: true, voiced: false },
  V: { group: 'labiodental', labelVi: 'Răng trên chạm môi dưới, rung dây thanh', jawOpen: 0.18, lipWidth: 0.95, lipRound: 0.08, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: true, voiced: true },
  TH: { group: 'interdental', labelVi: 'Đầu lưỡi đặt nhẹ giữa hai răng, thổi hơi', jawOpen: 0.24, lipWidth: 0.98, lipRound: 0.05, tongueMode: 'teeth', teethVisible: true, lowerLipTuck: false, voiced: false },
  DH: { group: 'interdental', labelVi: 'Đầu lưỡi giữa hai răng, rung dây thanh', jawOpen: 0.24, lipWidth: 0.98, lipRound: 0.05, tongueMode: 'teeth', teethVisible: true, lowerLipTuck: false, voiced: true },
  T: { group: 'alveolar', labelVi: 'Đầu lưỡi chạm nướu răng trên, bật hơi nhanh', jawOpen: 0.22, lipWidth: 0.96, lipRound: 0.05, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: false },
  D: { group: 'alveolar', labelVi: 'Đầu lưỡi chạm nướu trên, bật có tiếng', jawOpen: 0.22, lipWidth: 0.96, lipRound: 0.05, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  N: { group: 'alveolar', labelVi: 'Đầu lưỡi áp nướu trên, đẩy hơi qua mũi', jawOpen: 0.22, lipWidth: 0.96, lipRound: 0.05, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  S: { group: 'sibilant', labelVi: 'Hai hàm răng gần khép, xì hơi sắc nhẹ', jawOpen: 0.12, lipWidth: 1.12, lipRound: 0.0, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: false },
  Z: { group: 'sibilant', labelVi: 'Hai hàm răng gần khép, xì hơi có rung giọng', jawOpen: 0.12, lipWidth: 1.12, lipRound: 0.0, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  SH: { group: 'rounded_fricative', labelVi: 'Chu môi nhẹ ra trước, thổi hơi êm dài', jawOpen: 0.26, lipWidth: 0.72, lipRound: 0.72, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: false },
  ZH: { group: 'rounded_fricative', labelVi: 'Chu môi nhẹ ra trước, rung thanh quản', jawOpen: 0.26, lipWidth: 0.72, lipRound: 0.72, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  CH: { group: 'rounded_fricative', labelVi: 'Chu môi nhẹ, bật hơi mạnh từ nướu răng', jawOpen: 0.24, lipWidth: 0.74, lipRound: 0.68, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: false },
  JH: { group: 'rounded_fricative', labelVi: 'Chu môi nhẹ, bật hơi có rung thanh quản', jawOpen: 0.24, lipWidth: 0.74, lipRound: 0.68, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  K: { group: 'velar', labelVi: 'Cuống lưỡi nâng chạm vòm mềm, bật hơi', jawOpen: 0.34, lipWidth: 0.94, lipRound: 0.12, tongueMode: 'back', teethVisible: true, lowerLipTuck: false, voiced: false },
  G: { group: 'velar', labelVi: 'Cuống lưỡi chạm vòm mềm, bật có rung', jawOpen: 0.34, lipWidth: 0.94, lipRound: 0.12, tongueMode: 'back', teethVisible: true, lowerLipTuck: false, voiced: true },
  NG: { group: 'velar', labelVi: 'Cuống lưỡi áp vòm mềm, hơi ra qua mũi', jawOpen: 0.32, lipWidth: 0.94, lipRound: 0.12, tongueMode: 'back', teethVisible: true, lowerLipTuck: false, voiced: true },
  L: { group: 'lateral', labelVi: 'Đầu lưỡi cong chạm chân răng trên', jawOpen: 0.32, lipWidth: 0.98, lipRound: 0.08, tongueMode: 'tip_up', teethVisible: true, lowerLipTuck: false, voiced: true },
  R: { group: 'rhotic', labelVi: 'Chu môi nhẹ, cuộn đầu lưỡi vào trong', jawOpen: 0.3, lipWidth: 0.76, lipRound: 0.62, tongueMode: 'curl', teethVisible: false, lowerLipTuck: false, voiced: true },
  W: { group: 'rounded_back', labelVi: 'Chu môi tròn nhỏ rồi mở lướt ra sau', jawOpen: 0.18, lipWidth: 0.52, lipRound: 0.95, tongueMode: 'back', teethVisible: false, lowerLipTuck: false, voiced: true },
  Y: { group: 'wide_smile', labelVi: 'Kéo khóe miệng ngang nhẹ, thân lưỡi nâng cao', jawOpen: 0.2, lipWidth: 1.18, lipRound: 0.0, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  H: { group: 'neutral', labelVi: 'Mở miệng tự nhiên, đẩy luồng hơi nhẹ từ họng', jawOpen: 0.36, lipWidth: 0.98, lipRound: 0.1, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: false },
  HH: { group: 'neutral', labelVi: 'Mở miệng tự nhiên, đẩy luồng hơi nhẹ từ họng', jawOpen: 0.36, lipWidth: 0.98, lipRound: 0.1, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: false },
  IY: { group: 'wide_smile', labelVi: 'Môi dẹt cười rõ, ngân dài âm /iː/', jawOpen: 0.18, lipWidth: 1.24, lipRound: 0.0, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  IH: { group: 'wide_smile', labelVi: 'Môi hơi mở thả lỏng, âm /ɪ/ ngắn gọn', jawOpen: 0.28, lipWidth: 1.12, lipRound: 0.0, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: false, voiced: true },
  EH: { group: 'open_mid', labelVi: 'Há miệng vừa tự nhiên, lưỡi thả thấp trung bình', jawOpen: 0.44, lipWidth: 1.08, lipRound: 0.05, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: false, voiced: true },
  AE: { group: 'open_jaw', labelVi: 'Hạ hàm mở rộng, khóe môi kéo ngang âm /æ/', jawOpen: 0.72, lipWidth: 1.14, lipRound: 0.05, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: false, voiced: true },
  AA: { group: 'open_jaw', labelVi: 'Mở hàm sâu và tròn vừa, âm /ɑː/ thoáng', jawOpen: 0.84, lipWidth: 0.92, lipRound: 0.25, tongueMode: 'back', teethVisible: true, lowerLipTuck: false, voiced: true },
  AO: { group: 'rounded_back', labelVi: 'Tròn môi mở vừa, kéo lưỡi lùi sau', jawOpen: 0.56, lipWidth: 0.72, lipRound: 0.76, tongueMode: 'back', teethVisible: false, lowerLipTuck: false, voiced: true },
  AH: { group: 'neutral', labelVi: 'Thả lỏng hàm và môi tự nhiên ở vị trí giữa', jawOpen: 0.42, lipWidth: 0.96, lipRound: 0.12, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: true },
  ER: { group: 'rhotic', labelVi: 'Mở vừa, hơi chu môi và cong lưỡi âm /ɜːr/', jawOpen: 0.36, lipWidth: 0.78, lipRound: 0.58, tongueMode: 'curl', teethVisible: false, lowerLipTuck: false, voiced: true },
  UW: { group: 'rounded_back', labelVi: 'Chu môi tròn khép chặt, ngân dài âm /uː/', jawOpen: 0.16, lipWidth: 0.48, lipRound: 0.98, tongueMode: 'back', teethVisible: false, lowerLipTuck: false, voiced: true },
  UH: { group: 'rounded_back', labelVi: 'Chu môi nhẹ thả lỏng, âm /ʊ/ ngắn', jawOpen: 0.28, lipWidth: 0.62, lipRound: 0.78, tongueMode: 'back', teethVisible: false, lowerLipTuck: false, voiced: true },
  EY: { group: 'diphthong_glide', labelVi: 'Mở vừa rồi kéo dẹt môi lướt lên /ɪ/', jawOpen: 0.38, lipWidth: 1.16, lipRound: 0.02, tongueMode: 'ridge', teethVisible: true, lowerLipTuck: false, voiced: true },
  AY: { group: 'diphthong_glide', labelVi: 'Há rộng rồi khép nhẹ mỉm cười lên /ɪ/', jawOpen: 0.74, lipWidth: 1.06, lipRound: 0.06, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: false, voiced: true },
  OY: { group: 'diphthong_glide', labelVi: 'Tròn môi /ɔ/ rồi kéo ngang lướt sang /ɪ/', jawOpen: 0.48, lipWidth: 0.82, lipRound: 0.56, tongueMode: 'neutral', teethVisible: true, lowerLipTuck: false, voiced: true },
  OW: { group: 'diphthong_glide', labelVi: 'Mở vừa rồi thu tròn môi khép về /ʊ/', jawOpen: 0.42, lipWidth: 0.58, lipRound: 0.88, tongueMode: 'back', teethVisible: false, lowerLipTuck: false, voiced: true },
  AW: { group: 'diphthong_glide', labelVi: 'Há rộng /a/ rồi chu tròn môi về /ʊ/', jawOpen: 0.72, lipWidth: 0.68, lipRound: 0.72, tongueMode: 'back', teethVisible: false, lowerLipTuck: false, voiced: true },
  REST: { group: 'neutral', labelVi: 'Khẩu hình nghỉ tự nhiên, môi khép hờ', jawOpen: 0.08, lipWidth: 0.96, lipRound: 0.08, tongueMode: 'neutral', teethVisible: false, lowerLipTuck: false, voiced: false },
};

const IPA_TO_VISEME = {
  p: 'P', b: 'B', m: 'M', f: 'F', v: 'V',
  θ: 'TH', ð: 'DH', t: 'T', d: 'D', n: 'N',
  s: 'S', z: 'Z', ʃ: 'SH', ʒ: 'ZH',
  tʃ: 'CH', dʒ: 'JH', k: 'K', g: 'G', ɡ: 'G', ŋ: 'NG',
  l: 'L', r: 'R', ɹ: 'R', w: 'W', j: 'Y', h: 'HH',
  'iː': 'IY', i: 'IY', ɪ: 'IH', e: 'EH', ɛ: 'EH',
  æ: 'AE', 'ɑː': 'AA', ɑ: 'AA', ɒ: 'AA', 'ɔː': 'AO', ɔ: 'AO',
  ə: 'AH', ʌ: 'AH', 'ɜː': 'ER', ɜ: 'ER', ɚ: 'ER', ɝ: 'ER',
  'uː': 'UW', u: 'UW', ʊ: 'UH',
  eɪ: 'EY', aɪ: 'AY', ɔɪ: 'OY', oʊ: 'OW', əʊ: 'OW', aʊ: 'AW',
  ɪə: 'IH', eə: 'EH', ʊə: 'UH',
};

const MULTI_IPA_TOKENS = [
  'tʃ', 'dʒ', 'eɪ', 'aɪ', 'ɔɪ', 'oʊ', 'əʊ', 'aʊ', 'ɪə', 'eə', 'ʊə',
  'iː', 'uː', 'ɑː', 'ɔː', 'ɜː',
];

// Compact core lexicon for accurate offline IPA fallback (focus on high-frequency + tricky Vietnamese learner pairs)
const OFFLINE_IPA_LEXICON = {
  the: 'ðə', this: 'ðɪs', that: 'ðæt', they: 'ðeɪ', them: 'ðem', then: 'ðen', there: 'ðeə',
  think: 'θɪŋk', thin: 'θɪn', three: 'θriː', thank: 'θæŋk', thanks: 'θæŋks', thing: 'θɪŋ', both: 'boʊθ',
  tin: 'tɪn', tree: 'triː', tank: 'tæŋk', day: 'deɪ', den: 'den',
  sheep: 'ʃiːp', ship: 'ʃɪp', she: 'ʃiː', see: 'siː', shoe: 'ʃuː', sue: 'suː',
  chair: 'tʃeə', share: 'ʃeə', cheap: 'tʃiːp', vision: 'ˈvɪʒən', measure: 'ˈmeʒər',
  light: 'laɪt', right: 'raɪt', glass: 'ɡlæs', grass: 'ɡræs',
  bad: 'bæd', bed: 'bed', man: 'mæn', men: 'men', pan: 'pæn', pen: 'pen',
  fool: 'fuːl', full: 'fʊl', pool: 'puːl', pull: 'pʊl',
  vet: 'vet', wet: 'wet', vine: 'vaɪn', wine: 'waɪn',
  abandon: 'əˈbændən', acquire: 'əˈkwaɪər', achieve: 'əˈtʃiːv', adapt: 'əˈdæpt',
  hello: 'həˈloʊ', world: 'wɜːrld', plan: 'plæn', hope: 'hoʊp',
  water: 'ˈwɔːtər', weather: 'ˈweðər', mother: 'ˈmʌðər', father: 'ˈfɑːðər', brother: 'ˈbrʌðər',
  english: 'ˈɪŋɡlɪʃ', speak: 'spiːk', speaking: 'ˈspiːkɪŋ', listen: 'ˈlɪsən',
  important: 'ɪmˈpɔːrtənt', comfortable: 'ˈkʌmftərbəl',
  we: 'wiː', are: 'ɑːr', is: 'ɪz', do: 'duː', not: 'nɒt', don: 'doʊn',
  you: 'juː', your: 'jʊr', have: 'hæv', with: 'wɪð', from: 'frɒm',
  about: 'əˈbaʊt', time: 'taɪm', people: 'ˈpiːpəl', work: 'wɜːrk',
  good: 'ɡʊd', great: 'ɡreɪt', better: 'ˈbetər', very: 'ˈveri',
  movie: 'ˈmuːvi', novel: 'ˈnɒvəl', famous: 'ˈfeɪməs',
};

const CLOSE_PHONEME_PAIRS = [
  ['θ', 't'], ['θ', 's'], ['θ', 'f'],
  ['ð', 'd'], ['ð', 'z'],
  ['ʃ', 's'], ['ʒ', 'z'], ['tʃ', 'ʃ'], ['tʃ', 't'], ['dʒ', 'ʒ'], ['dʒ', 'd'],
  ['iː', 'ɪ'], ['uː', 'ʊ'], ['æ', 'e'], ['æ', 'ɛ'], ['ɑː', 'ʌ'], ['ɔː', 'ɒ'],
  ['l', 'r'], ['l', 'ɹ'], ['v', 'w'], ['p', 'b'], ['t', 'd'], ['k', 'g'], ['k', 'ɡ'], ['f', 'v'],
];

const PHONEME_TIPS_VI = {
  θ: 'Đặt đầu lưỡi nhẹ giữa hai hàm răng rồi thổi hơi êm (không bật như /t/).',
  ð: 'Đặt đầu lưỡi giữa hai răng và rung dây thanh quản (tránh đọc thành /d/ hoặc /z/).',
  ʃ: 'Chu môi nhẹ ra trước và đẩy hơi êm dài cho âm /ʃ/ (phân biệt rõ với /s/).',
  ʒ: 'Giữ khẩu hình giống /ʃ/ nhưng rung thanh quản nhẹ.',
  tʃ: 'Bật hơi gọn từ nướu răng kết hợp chu môi nhẹ để rõ âm /tʃ/.',
  dʒ: 'Bật âm /dʒ/ mạnh và có rung thanh quản, môi hơi chu.',
  'iː': 'Kéo khóe miệng ngang như mỉm cười và ngân dài hơn âm /ɪ/.',
  ɪ: 'Thả lỏng môi và phát âm /ɪ/ thật ngắn, gọn.',
  'uː': 'Chu môi tròn chặt và ngân dài âm /uː/.',
  ʊ: 'Thả lỏng môi hơn, đọc âm /ʊ/ ngắn và dứt khoát.',
  æ: 'Mở rộng hàm dưới và hơi kéo ngang khóe môi để phân biệt /æ/ với /e/.',
  r: 'Chu môi nhẹ và cuộn đầu lưỡi vào trong, không chạm nướu răng trên.',
  ɹ: 'Chu môi nhẹ và cuộn đầu lưỡi vào trong, không chạm nướu răng trên.',
  l: 'Nâng đầu lưỡi chạm nhẹ chân răng cửa trên.',
  v: 'Răng cửa trên chạm nhẹ môi dưới và rung giọng (khác với chu môi /w/).',
  t: 'Đừng quên bật nhẹ âm cuối /t/ ở cuối từ.',
  d: 'Giữ rõ âm cuối /d/ có rung thanh quản nhẹ.',
  s: 'Xì hơi nhẹ ở âm cuối /s/ để không bị nuốt âm.',
  z: 'Xì hơi nhẹ kèm rung giọng ở âm cuối /z/.',
  k: 'Bật nhẹ âm /k/ từ cuống lưỡi.',
};

export function getVisemeDescriptor(code) {
  const key = String(code || 'REST').toUpperCase();
  return CMU39_VISEMES[key] || CMU39_VISEMES.REST;
}

export function phonemeToViseme(phoneme) {
  if (!phoneme) return 'REST';
  const clean = String(phoneme).replace(/[ˈˌ./\s[\]]/g, '').replace(/ɡ/g, 'g');
  if (IPA_TO_VISEME[clean]) return IPA_TO_VISEME[clean];
  if (clean.length > 1 && IPA_TO_VISEME[clean[0]]) return IPA_TO_VISEME[clean[0]];
  return 'REST';
}

export function ipaToPhonemes(ipa) {
  if (!ipa) return [];
  const raw = String(ipa).replace(/[ˈˌ./[\]\s]/g, '').replace(/ɡ/g, 'g');
  const tokens = [];
  let i = 0;
  while (i < raw.length) {
    let matched = '';
    for (const multi of MULTI_IPA_TOKENS) {
      if (raw.startsWith(multi, i)) {
        matched = multi;
        break;
      }
    }
    if (matched) {
      tokens.push(matched);
      i += matched.length;
    } else {
      const ch = raw[i];
      if (ch !== 'ː') tokens.push(ch);
      i += 1;
    }
  }
  return tokens;
}

function g2pFallback(word) {
  const w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  if (OFFLINE_IPA_LEXICON[w]) return OFFLINE_IPA_LEXICON[w];

  const rules = [
    ['tion', 'ʃən'], ['sion', 'ʒən'], ['tious', 'ʃəs'], ['ough', 'ɔː'],
    ['eigh', 'eɪ'], ['igh', 'aɪ'], ['tch', 'tʃ'], ['ch', 'tʃ'],
    ['sh', 'ʃ'], ['th', 'θ'], ['ph', 'f'], ['ng', 'ŋ'], ['ck', 'k'],
    ['qu', 'kw'], ['ee', 'iː'], ['ea', 'iː'], ['oo', 'uː'],
    ['ai', 'eɪ'], ['ay', 'eɪ'], ['oa', 'oʊ'], ['ow', 'aʊ'],
    ['ou', 'aʊ'], ['oi', 'ɔɪ'], ['oy', 'ɔɪ'], ['er', 'ər'],
    ['ar', 'ɑːr'], ['or', 'ɔːr'], ['ir', 'ɜːr'], ['ur', 'ɜːr'],
  ];

  let out = '';
  let i = 0;
  while (i < w.length) {
    let hit = false;
    for (const [pat, rep] of rules) {
      if (w.startsWith(pat, i)) {
        out += rep;
        i += pat.length;
        hit = true;
        break;
      }
    }
    if (hit) continue;
    const ch = w[i];
    if (ch === 'e' && i === w.length - 1 && w.length > 2) {
      i += 1;
      continue;
    }
    const singleMap = {
      a: 'æ', e: 'e', i: 'ɪ', o: 'ɒ', u: 'ʌ', y: i === 0 ? 'j' : 'i',
      c: 'k', j: 'dʒ', x: 'ks', r: 'r',
    };
    out += singleMap[ch] || ch;
    i += 1;
  }
  return out;
}

export function textToPhonemesAndVisemes(text, accent = 'us') {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z'\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const wordEntries = words.map((raw) => {
    const clean = raw.replace(/^'+|'+$/g, '');
    let ipa = g2pFallback(clean);
    if (accent === 'uk') {
      ipa = ipa.replace(/oʊ/g, 'əʊ').replace(/ɑːr$/g, 'ɑː');
    }
    const phonemes = ipaToPhonemes(ipa);
    const visemes = phonemes.map(phonemeToViseme);
    return { word: clean, ipa: ipa ? `/${ipa}/` : '', phonemes, visemes };
  });

  const ipaText = wordEntries.map((w) => w.ipa.replace(/^\/|\/$/g, '')).filter(Boolean).join(' ');
  return {
    ipa_text: ipaText ? `/${ipaText}/` : '',
    words: wordEntries,
  };
}

function isClosePhoneme(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return CLOSE_PHONEME_PAIRS.some(
    ([x, y]) => (x === a && y === b) || (x === b && y === a)
  );
}

export function getPhonemeTipVi(expected, heard) {
  if (!expected) return null;
  if (PHONEME_TIPS_VI[expected]) return PHONEME_TIPS_VI[expected];
  if (heard && isClosePhoneme(expected, heard)) {
    return `Phân biệt rõ âm /${expected}/ với /${heard}/ khi phát âm.`;
  }
  return `Chú ý khẩu hình của âm /${expected}/ để đọc rõ hơn.`;
}

function alignPhonemeSequences(exp, hrd) {
  const m = exp.length;
  const n = hrd.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) dp[i][0] = i;
  for (let j = 1; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = exp[i - 1] === hrd[j - 1] ? 0 : isClosePhoneme(exp[i - 1], hrd[j - 1]) ? 0.45 : 1;
      dp[i][j] = Math.min(dp[i - 1][j - 1] + cost, dp[i - 1][j] + 1, dp[i][j - 1] + 1);
    }
  }

  const aligned = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const cost = exp[i - 1] === hrd[j - 1] ? 0 : isClosePhoneme(exp[i - 1], hrd[j - 1]) ? 0.45 : 1;
      if (Math.abs(dp[i][j] - (dp[i - 1][j - 1] + cost)) < 1e-6) {
        const status = cost === 0 ? 'ok' : cost < 1 ? 'approx' : 'miss';
        aligned.push({
          expected: exp[i - 1],
          heard: hrd[j - 1],
          status,
          tip_vi: status === 'ok' ? null : getPhonemeTipVi(exp[i - 1], hrd[j - 1]),
        });
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && Math.abs(dp[i][j] - (dp[i - 1][j] + 1)) < 1e-6) {
      aligned.push({
        expected: exp[i - 1],
        heard: null,
        status: 'miss',
        tip_vi: getPhonemeTipVi(exp[i - 1], null),
      });
      i -= 1;
    } else {
      aligned.push({
        expected: null,
        heard: hrd[j - 1],
        status: 'miss',
        tip_vi: null,
      });
      j -= 1;
    }
  }

  aligned.reverse();
  return { aligned, distance: dp[m][n] };
}

export function assessPronunciationClientFallback(
  expectedText,
  spokenTranscript,
  accent = 'us',
  durationMs = 0
) {
  const expData = textToPhonemesAndVisemes(expectedText, accent);
  const hrdData = textToPhonemesAndVisemes(spokenTranscript, accent);

  const expWords = expData.words;
  const hrdWords = hrdData.words;

  let totalPhonemes = 0;
  let totalPhonemeCost = 0;
  let wrongWords = 0;
  const tips = [];
  const tipSeen = new Set();

  const words = expWords.map((ew, idx) => {
    const hw = hrdWords[idx] || hrdWords.find((item) => item.word === ew.word) || null;
    const expPh = ew.phonemes;
    const hrdPh = hw ? hw.phonemes : [];
    const { aligned, distance } = alignPhonemeSequences(expPh, hrdPh);
    const denom = Math.max(1, expPh.length);
    totalPhonemes += denom;
    totalPhonemeCost += Math.min(denom, distance);

    const errRatio = Math.min(1, distance / denom);
    const status = errRatio === 0 ? 'ok' : errRatio <= 0.55 && hrdPh.length > 0 ? 'approx' : 'miss';
    if (status !== 'ok') wrongWords += 1;

    for (const p of aligned) {
      if (p.tip_vi && !tipSeen.has(p.tip_vi) && tips.length < 3) {
        tipSeen.add(p.tip_vi);
        tips.push(p.tip_vi);
      }
    }

    return {
      word: ew.word,
      status,
      expected_ipa: ew.ipa,
      heard_ipa: hw?.ipa || '',
      confidence: Number(Math.max(0, 1 - errRatio).toFixed(2)),
      phonemes: aligned,
      visemes: ew.visemes.length > 0 ? ew.visemes : ['REST'],
    };
  });

  const per = totalPhonemes > 0 ? Math.min(1, totalPhonemeCost / totalPhonemes) : 1;
  const wer = expWords.length > 0 ? Math.min(1, wrongWords / expWords.length) : 1;
  let score = Math.round(100 * (0.65 * (1 - per) + 0.35 * (1 - wer)));
  if (durationMs > 0 && durationMs < 150 && expWords.length > 1) {
    score = Math.max(0, score - 5);
  }
  score = Math.max(0, Math.min(100, score));

  return {
    score,
    engine: 'client_fallback',
    expected_ipa: expData.ipa_text,
    heard_ipa: hrdData.ipa_text,
    phoneme_error_rate: Number(per.toFixed(3)),
    word_error_rate: Number(wer.toFixed(3)),
    words,
    coaching_tips_vi: tips,
  };
}

export async function assessPronunciation({
  expectedText,
  spokenTranscript,
  accent = 'us',
  durationMs = 0,
  signal = null,
}) {
  const normalizedAccent = accent === 'uk' || accent === 'en-GB' ? 'uk' : 'us';
  const fallback = () =>
    assessPronunciationClientFallback(expectedText, spokenTranscript, normalizedAccent, durationMs);

  if (typeof fetch !== 'function') {
    return fallback();
  }

  try {
    const res = await fetch('/api/pronunciation/assess', {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({
        expected_text: String(expectedText || '').slice(0, 300),
        spoken_transcript: String(spokenTranscript || '').slice(0, 400),
        accent: normalizedAccent,
        duration_ms: Math.max(0, Math.min(60000, Math.round(durationMs || 0))),
      }),
      signal,
    });

    if (!res.ok) {
      return fallback();
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.words)) {
      return fallback();
    }
    return data;
  } catch {
    return fallback();
  }
}
