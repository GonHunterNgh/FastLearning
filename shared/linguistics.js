/**
 * QuizFast Shared Client-Side Linguistics Engine (Pure ES Module, 0 deps).
 * Single source of truth for BOTH Frontend (Vite) and Chrome Extension (MV3).
 *
 * Sync to extension via: bash scripts/sync-shared-extension.sh
 */

// ---------------------------------------------------------------------------
// 1. Lemmatizer-lite v2 (irregular verbs/nouns/comparatives + regular rules)
// ---------------------------------------------------------------------------
export const IRREGULAR_MAP = {
  went: 'go', gone: 'go', came: 'come', took: 'take', taken: 'take',
  saw: 'see', seen: 'see', got: 'get', gotten: 'get', made: 'make',
  did: 'do', done: 'do', said: 'say', had: 'have',
  was: 'be', were: 'be', been: 'be', am: 'be', is: 'be', are: 'be',
  gave: 'give', given: 'give', found: 'find', told: 'tell',
  became: 'become', left: 'leave', felt: 'feel', brought: 'bring',
  thought: 'think', began: 'begin', begun: 'begin', kept: 'keep',
  held: 'hold', wrote: 'write', written: 'write', stood: 'stand',
  heard: 'hear', let: 'let', meant: 'mean', set: 'set', met: 'meet',
  ran: 'run', paid: 'pay', sat: 'sit', spoke: 'speak', spoken: 'speak',
  lay: 'lie', lain: 'lie', led: 'lead', read: 'read',
  grew: 'grow', grown: 'grow', lost: 'lose', fell: 'fall', fallen: 'fall',
  sent: 'send', built: 'build', understood: 'understand',
  drew: 'draw', drawn: 'draw', broke: 'break', broken: 'break',
  spent: 'spend', cut: 'cut', rose: 'rise', risen: 'rise',
  drove: 'drive', driven: 'drive', bought: 'buy', wore: 'wear', worn: 'wear',
  chose: 'choose', chosen: 'choose', ate: 'eat', eaten: 'eat',
  caught: 'catch', taught: 'teach', sang: 'sing', sung: 'sing',
  drank: 'drink', drunk: 'drink', swam: 'swim', swum: 'swim',
  blew: 'blow', blown: 'blow', flew: 'fly', flown: 'fly',
  knew: 'know', known: 'know', threw: 'throw', thrown: 'throw',
  slept: 'sleep', struck: 'strike', stricken: 'strike', won: 'win',
  sold: 'sell', wound: 'wind', froze: 'freeze', frozen: 'freeze',
  shook: 'shake', shaken: 'shake', shone: 'shine', hid: 'hide', hidden: 'hide',
  tore: 'tear', torn: 'tear', forgot: 'forget', forgotten: 'forget',
  hung: 'hang', bit: 'bite', bitten: 'bite', rode: 'ride', ridden: 'ride',
  forgave: 'forgive', forgiven: 'forgive', lit: 'light', sought: 'seek',
  wept: 'weep', bent: 'bend', crept: 'creep', lying: 'lie', dying: 'die',
  swung: 'swing', sank: 'sink', sunk: 'sink', dug: 'dig', fed: 'feed',
  bled: 'bleed', fled: 'flee', sped: 'speed', swept: 'sweep', knelt: 'kneel',
  dealt: 'deal', woke: 'wake', woken: 'wake', swore: 'swear', sworn: 'swear',
  wove: 'weave', woven: 'weave', withdrew: 'withdraw', withdrawn: 'withdraw',
  overcame: 'overcome', undertook: 'undertake', undertaken: 'undertake',
  forbade: 'forbid', forbidden: 'forbid', slid: 'slide', spun: 'spin',
  stung: 'sting', clung: 'cling', flung: 'fling', wrung: 'wring', bred: 'breed',
  dreamt: 'dream', burnt: 'burn', learnt: 'learn', spelt: 'spell', spoilt: 'spoil',
  children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth',
  geese: 'goose', mice: 'mouse', lice: 'louse', oxen: 'ox', people: 'person',
  analyses: 'analysis', criteria: 'criterion', phenomena: 'phenomenon',
  cacti: 'cactus', fungi: 'fungus', alumni: 'alumnus', indices: 'index',
  matrices: 'matrix', crises: 'crisis', theses: 'thesis', hypotheses: 'hypothesis',
  diagnoses: 'diagnosis', bases: 'basis', appendices: 'appendix',
  parentheses: 'parenthesis', oases: 'oasis', stimuli: 'stimulus',
  radii: 'radius', curricula: 'curriculum', strata: 'stratum', memoranda: 'memorandum',
  better: 'good', best: 'good', worse: 'bad', worst: 'bad',
  less: 'little', least: 'little', more: 'much', most: 'much',
  farther: 'far', furthest: 'far', further: 'far',
};

export const AMBIGUOUS_WORDS = new Set(['wound', 'more', 'most', 'less', 'least', 'lay', 'bases']);

const UK_OUR_EXCEPTIONS = new Set([
  'four', 'pour', 'tour', 'sour', 'hour', 'your', 'flour', 'scour',
  'devour', 'velour', 'contour', 'detour', 'glamour',
]);

function ukToUsLemmaVariant(w) {
  if (!/^[a-z]{5,}$/.test(w)) return null;
  const baseOur = w.endsWith('ours') ? w.slice(0, -1) : w;
  if (baseOur.endsWith('our') && UK_OUR_EXCEPTIONS.has(baseOur)) return null;
  const v = w
    .replace(/^(defen|offen|preten|licen)ce(s|d)?$/, '$1se$2')
    .replace(/^practis(e|es|ed|ing)$/, 'practic$1')
    .replace(/isation(s?)$/, 'ization$1')
    .replace(/([a-z]{3,})ise(d|s|r|rs|ment)?$/, '$1ize$2')
    .replace(/yse(d|s|r|rs)?$/, 'yze$1')
    .replace(/([a-z]{2,})our(s|ful|ite|ing|ed|able|ly)?$/, '$1or$2')
    .replace(/^(cent|theat|met|lit|fib|somb|spect|calib|lust)re(s?)$/, '$1er$2')
    .replace(/^(dialog|catalog|analog|monolog|prolog|epilog)ue(s?)$/, '$1$2')
    .replace(/^programme(s?)$/, 'program$1')
    .replace(/^(travell|cancell|modell|labell|signall|marvell|jewell|counsell)(ed|ing|er|ers)$/, (m, stem, suf) => stem.slice(0, -1) + suf);
  return v !== w ? v : null;
}

export function lemmaCandidates(word) {
  let w = String(word || '').trim().toLowerCase().replace(/’/g, "'");
  if (!w) return [];
  const out = [];
  const push = (s) => { if (s && s.length >= 1 && !out.includes(s)) out.push(s); };

  // Possessive forms: teacher's -> teacher, children's -> child/children, users' -> users/user
  const possBase = w.endsWith("'s") && w.length > 2
    ? w.slice(0, -2)
    : (w.endsWith("s'") && w.length > 2 ? w.slice(0, -1) : null);
  if (possBase) {
    if (IRREGULAR_MAP[possBase] && !AMBIGUOUS_WORDS.has(possBase)) push(IRREGULAR_MAP[possBase]);
    push(possBase);
    w = possBase;
  }

  if (IRREGULAR_MAP[w] && !AMBIGUOUS_WORDS.has(w)) push(IRREGULAR_MAP[w]);
  push(w);

  const usVariant = ukToUsLemmaVariant(w);
  if (usVariant) push(usVariant);

  const undouble = (s) => (
    s.length >= 2 && s[s.length - 1] === s[s.length - 2] && !'aeiou'.includes(s[s.length - 1])
      ? s.slice(0, -1)
      : null
  );

  if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ing') && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem);
    push(undouble(stem));
    push(stem + 'e');
  }
  if (w.endsWith('ed') && w.length > 3) {
    const stem = w.slice(0, -2);
    push(stem);
    push(undouble(stem));
    push(stem + 'e');
    if (w.endsWith('ied')) push(w.slice(0, -3) + 'y');
  }
  if (w.endsWith('es') && w.length > 3) {
    push(w.slice(0, -2));
    push(w.slice(0, -1));
  }
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 2) push(w.slice(0, -1));
  // -ves -> -fe / -f placed AFTER -s so -ve+s verbs (serves, saves, gives, lives) resolve to base verb first
  if (w.endsWith('ves') && w.length > 4) {
    push(w.slice(0, -3) + 'fe'); // knives -> knife, wives -> wife
    push(w.slice(0, -3) + 'f');  // wolves -> wolf, shelves -> shelf, leaves -> leaf
  }

  if (w.endsWith('er') && w.length > 3) {
    const stem = w.slice(0, -2);
    push(stem);
    push(undouble(stem));
    push(stem + 'e');
    if (w.endsWith('ier')) push(w.slice(0, -3) + 'y');
  }
  if (w.endsWith('est') && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem);
    push(undouble(stem));
    push(stem + 'e');
    if (w.endsWith('iest')) push(w.slice(0, -4) + 'y');
  }

  // Apply UK->US normalization on extracted stems as well (e.g. colours->colour->color, organised->organise->organize)
  const snapLen = out.length;
  for (let i = 0; i < snapLen; i += 1) {
    const stemUs = ukToUsLemmaVariant(out[i]);
    if (stemUs) push(stemUs);
  }

  // Ambiguous irregulars (e.g. bases->basis, wound->wind) stay AFTER regular stems (bases->base)
  if (IRREGULAR_MAP[w] && AMBIGUOUS_WORDS.has(w)) push(IRREGULAR_MAP[w]);

  return out;
}

// ---------------------------------------------------------------------------
// 2. US <-> UK Spelling Normalizer
// ---------------------------------------------------------------------------
export function normalizeUkUsSpelling(word) {
  return String(word || '')
    .trim()
    .toLowerCase()
    .replace(/[\s._'’-]+/g, '')
    .replace(/^(defen|offen|preten|licen)ce(s|d)?$/, '$1se$2')
    .replace(/^practis(e|es|ed|ing)$/, 'practic$1')
    .replace(/isation/g, 'ization')
    .replace(/ise(?=d|s|r|rs|ment|$)/g, 'ize')
    .replace(/yse(?=d|s|r|rs|$)/g, 'yze')
    .replace(/our(?=s$|ful|ite|ing|ed|able|ly|$)/g, 'or')
    .replace(/ll(?=ed|ing|er|or|ist)/g, 'l')
    .replace(/([bcdfghjklmnpqrstvwxz])re$/g, '$1er')
    .replace(/ogue$/g, 'og')
    .replace(/mme$/g, 'm')
    .replace(/judgement/g, 'judgment')
    .replace(/enquir/g, 'inquir')
    .replace(/ae|oe/g, 'e');
}

export function isUsUkVariant(wordA, wordB) {
  const a = String(wordA || '').trim().toLowerCase();
  const b = String(wordB || '').trim().toLowerCase();
  if (!a || !b || a === b || Math.min(a.length, b.length) < 4) return false;
  return normalizeUkUsSpelling(a) === normalizeUkUsSpelling(b);
}

// ---------------------------------------------------------------------------
// 3. Client-side Inflectional IPA Synthesizer (-s/-es/-ed/-ing/-er/-est)
// ---------------------------------------------------------------------------
const IRREGULAR_INFLECTION_IPA = {
  'do does': '/dʌz/',
  'say says': '/sez/',
};

const SIBILANT_ENDS = new Set(['s', 'z', 'ʃ', 'ʒ', 'tʃ', 'dʒ']);
const VOICELESS_ENDS = new Set(['p', 't', 'k', 'f', 'θ', 's', 'ʃ', 'tʃ']);
const CONS_Y_RE = /[^aeiou]y$/;
const SIBILANT_ORTH_RE = /(?:[sxz]|ch|sh)$/;
const CVC_RE = /[^aeiou][aeiou][^aeiouwxy]$/;

function _isSingleSyllableOrth(w) {
  return (w.match(/[aeiou]+/g) || []).length === 1;
}

function _buildInflectionMap(base) {
  const t = String(base || '').trim().toLowerCase();
  const map = new Map();
  if (!t) return map;
  const set = (form, suffix) => { if (!map.has(form)) map.set(form, suffix); };
  const qNorm = t.replace(/qu/g, 'q');
  const isCvc = CVC_RE.test(qNorm);
  const isMono = _isSingleSyllableOrth(qNorm);
  const doubled = t + t[t.length - 1];
  const addBoth = (ext, kind) => {
    if (!(isCvc && isMono)) set(t + ext, kind);
    if (isCvc) set(doubled + ext, kind);
  };

  set(t + "'s", 's');
  if (CONS_Y_RE.test(t)) set(t.slice(0, -1) + 'ies', 's');
  else if (SIBILANT_ORTH_RE.test(t)) {
    set(t + 'es', 's');
    if (t.endsWith('ch')) set(t + 's', 's');
  } else if (t.endsWith('o')) {
    set(t + 's', 's');
    set(t + 'es', 's');
  } else {
    set(t + 's', 's');
  }

  const ckStem = t.endsWith('c') ? t + 'k' : null;
  if (t.endsWith('e')) {
    set(t + 'd', 'ed');
    set(t + 'r', 'er');
    set(t + 'st', 'est');
  } else if (CONS_Y_RE.test(t)) {
    const iStem = t.slice(0, -1) + 'i';
    set(iStem + 'ed', 'ed');
    set(iStem + 'er', 'er');
    set(iStem + 'est', 'est');
  } else {
    addBoth('ed', 'ed');
    addBoth('er', 'er');
    addBoth('est', 'est');
    if (ckStem) {
      set(ckStem + 'ed', 'ed');
      set(ckStem + 'er', 'er');
    }
  }

  if (t.endsWith('ie')) set(t.slice(0, -2) + 'ying', 'ing');
  else if (t.endsWith('e')) {
    set(t.slice(0, -1) + 'ing', 'ing');
    if (/(?:ee|ye|oe|ge|ue)$/.test(t) || t.length <= 2) set(t + 'ing', 'ing');
  } else {
    addBoth('ing', 'ing');
    if (ckStem) set(ckStem + 'ing', 'ing');
  }
  return map;
}

export function synthesizeInflectionIpa(baseWord, surfaceWord, baseIpa) {
  const b = String(baseWord || '').trim().toLowerCase();
  const s = String(surfaceWord || '').trim().toLowerCase();
  if (!b || !s || b === s) return null;
  const kind = _buildInflectionMap(b).get(s);
  if (!kind) return null;
  const irr = IRREGULAR_INFLECTION_IPA[`${b} ${s}`];
  if (irr) return irr;

  let core = String(baseIpa || '').trim().replace(/^\/+|\/+$/g, '').trim();
  if (!core || /[\s,;/]/.test(core)) return null;
  const hasLinkingR = /\(r\)$/.test(core);
  core = core.replace(/\(r\)$/, '');
  if (!core) return null;

  const tail2 = core.slice(-2);
  const lastPhoneme = (tail2 === 'tʃ' || tail2 === 'dʒ') ? tail2 : core.slice(-1);
  let ending;
  switch (kind) {
    case 's':
      ending = SIBILANT_ENDS.has(lastPhoneme) ? 'ɪz' : VOICELESS_ENDS.has(lastPhoneme) ? 's' : 'z';
      break;
    case 'ed':
      ending = (lastPhoneme === 't' || lastPhoneme === 'd') ? 'ɪd' : VOICELESS_ENDS.has(lastPhoneme) ? 't' : 'd';
      break;
    case 'ing':
      ending = 'ɪŋ';
      break;
    case 'er':
      ending = 'ə(r)';
      break;
    default:
      ending = 'ɪst';
  }
  if (/^[ɪə]/.test(ending)) {
    if (hasLinkingR) core += 'r';
    if (!core.includes('ˈ')) core = 'ˈ' + core;
  }
  return `/${core}${ending}/`;
}

// ---------------------------------------------------------------------------
// 4. Heteronym Metadata (~50 high-frequency English heteronyms)
// ---------------------------------------------------------------------------
export const HETERONYM_MAP = {
  abuse: { n: '/əˈbjuːs/', v: '/əˈbjuːz/' },
  advocate: { n: '/ˈædvəkət/', v: '/ˈædvəkeɪt/' },
  attribute: { n: '/ˈætrɪbjuːt/', v: '/əˈtrɪbjuːt/' },
  close: { adj: '/kləʊs/', v: '/kləʊz/' },
  conduct: { n: '/ˈkɒndʌkt/', v: '/kənˈdʌkt/' },
  conflict: { n: '/ˈkɒnflɪkt/', v: '/kənˈflɪkt/' },
  content: { n: '/ˈkɒntent/', adj: '/kənˈtent/' },
  contest: { n: '/ˈkɒntest/', v: '/kənˈtest/' },
  contract: { n: '/ˈkɒntrækt/', v: '/kənˈtrækt/' },
  contrast: { n: '/ˈkɒntrɑːst/', v: '/kənˈtrɑːst/' },
  decrease: { n: '/ˈdiːkriːs/', v: '/dɪˈkriːs/' },
  desert: { n: '/ˈdezət/', v: '/dɪˈzɜːt/' },
  document: { n: '/ˈdɒkjumənt/', v: '/ˈdɒkjument/' },
  estimate: { n: '/ˈestɪmət/', v: '/ˈestɪmeɪt/' },
  excuse: { n: '/ɪkˈskjuːs/', v: '/ɪkˈskjuːz/' },
  export: { n: '/ˈekspɔːt/', v: '/ɪkˈspɔːt/' },
  extract: { n: '/ˈekstrækt/', v: '/ɪkˈstrækt/' },
  graduate: { n: '/ˈɡrædʒuət/', v: '/ˈɡrædʒueɪt/' },
  house: { n: '/haʊs/', v: '/haʊz/' },
  impact: { n: '/ˈɪmpækt/', v: '/ɪmˈpækt/' },
  import: { n: '/ˈɪmpɔːt/', v: '/ɪmˈpɔːt/' },
  increase: { n: '/ˈɪŋkriːs/', v: '/ɪnˈkriːs/' },
  insult: { n: '/ˈɪnsʌlt/', v: '/ɪnˈsʌlt/' },
  live: { v: '/lɪv/', adj: '/laɪv/' },
  minute: { n: '/ˈmɪnɪt/', adj: '/maɪˈnjuːt/' },
  object: { n: '/ˈɒbdʒɪkt/', v: '/əbˈdʒekt/' },
  permit: { n: '/ˈpɜːmɪt/', v: '/pəˈmɪt/' },
  present: { n: '/ˈpreznt/', v: '/prɪˈzent/' },
  produce: { n: '/ˈprɒdjuːs/', v: '/prəˈdjuːs/' },
  progress: { n: '/ˈprəʊɡres/', v: '/prəˈɡres/' },
  project: { n: '/ˈprɒdʒekt/', v: '/prəˈdʒekt/' },
  protest: { n: '/ˈprəʊtest/', v: '/prəˈtest/' },
  read: { v_pres: '/riːd/', v_past: '/red/' },
  record: { n: '/ˈrekɔːd/', v: '/rɪˈkɔːd/' },
  separate: { adj: '/ˈseprət/', v: '/ˈsepəreɪt/' },
  survey: { n: '/ˈsɜːveɪ/', v: '/səˈveɪ/' },
  suspect: { n: '/ˈsʌspekt/', v: '/səˈspekt/' },
  tear: { n: '/tɪə(r)/', v: '/teə(r)/' },
  transfer: { n: '/ˈtrænsfɜː(r)/', v: '/trænsˈfɜː(r)/' },
  transport: { n: '/ˈtrænspɔːt/', v: '/trænˈspɔːt/' },
  update: { n: '/ˈʌpdeɪt/', v: '/ʌpˈdeɪt/' },
  use: { n: '/juːs/', v: '/juːz/' },
  wind: { n: '/wɪnd/', v: '/waɪnd/' },
};

export function isHeteronym(word) {
  const w = String(word || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(HETERONYM_MAP, w);
}

// ---------------------------------------------------------------------------
// 5. Vietnamese diacritic detection (for bidirectional lookup UX)
// Keep in sync with backend/routes/dictionary_routes.py::_has_vietnamese_diacritics
// (and extension/src/linguistics.js via scripts/sync-shared-extension.sh).
// ---------------------------------------------------------------------------
// Common English loanwords carrying acute/grave accents that must NOT be treated as Vietnamese.
const EN_ACCENTED_LOANWORDS = new Set([
  'cafe', 'cafes', 'resume', 'resumes', 'cliche', 'cliches', 'fiance', 'fiancee',
  'protege', 'saute', 'naive', 'deja', 'voila', 'pate', 'entree', 'attache',
  'expose', 'souffle', 'soiree', 'matinee', 'risque', 'touche', 'passe',
  'consomme', 'communique', 'flambe', 'puree', 'melee', 'creme', 'facade',
]);
const VI_DIACRITIC_RE = /(?:[\u0302\u0306\u0309\u031B\u0323\u0110\u0111]|[aeiouyAEIOUY][\u0300\u0301\u0303])/;

export function hasVietnameseDiacritics(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const nfd = raw.normalize('NFD');
  if (!VI_DIACRITIC_RE.test(nfd)) return false;
  // Check token-by-token so phrases like "déjà vu" or "café au lait" stay English
  // while mixed Vietnamese phrases like "quán café" remain Vietnamese.
  const tokens = nfd.split(/[\s,.;:!?()[\]"'/-]+/).filter(Boolean);
  const accentedTokens = tokens.filter((t) => VI_DIACRITIC_RE.test(t));
  if (accentedTokens.length === 0) return false;
  const allLoanwords = accentedTokens.every((t) =>
    EN_ACCENTED_LOANWORDS.has(t.replace(/[\u0300-\u036f]/g, '').toLowerCase())
  );
  return !allLoanwords;
}
