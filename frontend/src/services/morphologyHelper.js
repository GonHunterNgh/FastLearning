// Deterministic Word Family (Morphology) & Dual US/UK IPA helper.
// Uses ONLY explicit dictionary entry fields + a verified curated table of core
// IELTS/TOEIC academic word families. Never synthesizes or hallucinates unverified words.

import { isUsUkVariant, normalizeUkUsSpelling } from '../../../shared/linguistics.js';

export const WORD_FAMILY_TABLE = [
  { noun: ['acceptance'], verb: ['accept'], adj: ['acceptable', 'unacceptable'], adv: ['acceptably'] },
  { noun: ['access', 'accessibility'], verb: ['access'], adj: ['accessible', 'inaccessible'], adv: [] },
  { noun: ['accuracy', 'inaccuracy'], verb: [], adj: ['accurate', 'inaccurate'], adv: ['accurately'] },
  { noun: ['achievement', 'achiever'], verb: ['achieve'], adj: ['achievable'], adv: [] },
  { noun: ['acquisition'], verb: ['acquire'], adj: ['acquired'], adv: [] },
  { noun: ['action', 'activity'], verb: ['act', 'activate'], adj: ['active', 'inactive'], adv: ['actively'] },
  { noun: ['adaptation', 'adaptability'], verb: ['adapt'], adj: ['adaptable', 'adaptive'], adv: [] },
  { noun: ['addition'], verb: ['add'], adj: ['additional'], adv: ['additionally'] },
  { noun: ['agreement', 'disagreement'], verb: ['agree', 'disagree'], adj: ['agreeable'], adv: ['agreeably'] },
  { noun: ['analysis', 'analyst'], verb: ['analyze'], adj: ['analytical'], adv: ['analytically'] },
  { noun: ['application', 'applicant'], verb: ['apply'], adj: ['applicable', 'applied'], adv: [] },
  { noun: ['approval', 'disapproval'], verb: ['approve', 'disapprove'], adj: ['approved'], adv: ['approvingly'] },
  { noun: ['assessment'], verb: ['assess'], adj: ['assessable'], adv: [] },
  { noun: ['assumption'], verb: ['assume'], adj: ['assumed'], adv: [] },
  { noun: ['benefit', 'beneficiary'], verb: ['benefit'], adj: ['beneficial'], adv: ['beneficially'] },
  { noun: ['communication', 'communicator'], verb: ['communicate'], adj: ['communicative'], adv: [] },
  { noun: ['comparison'], verb: ['compare'], adj: ['comparable', 'comparative'], adv: ['comparatively'] },
  { noun: ['competition', 'competitor'], verb: ['compete'], adj: ['competitive'], adv: ['competitively'] },
  { noun: ['completion'], verb: ['complete'], adj: ['complete', 'incomplete'], adv: ['completely'] },
  { noun: ['conclusion'], verb: ['conclude'], adj: ['conclusive', 'inconclusive'], adv: ['conclusively'] },
  { noun: ['confidence'], verb: ['confide'], adj: ['confident'], adv: ['confidently'] },
  { noun: ['connection', 'connectivity'], verb: ['connect', 'disconnect'], adj: ['connected'], adv: [] },
  { noun: ['consideration'], verb: ['consider'], adj: ['considerable', 'considerate'], adv: ['considerably'] },
  { noun: ['consumer', 'consumption'], verb: ['consume'], adj: ['consumable'], adv: [] },
  { noun: ['contribution', 'contributor'], verb: ['contribute'], adj: ['contributory'], adv: [] },
  { noun: ['cooperation'], verb: ['cooperate'], adj: ['cooperative'], adv: ['cooperatively'] },
  { noun: ['creation', 'creativity', 'creator'], verb: ['create'], adj: ['creative'], adv: ['creatively'] },
  { noun: ['critic', 'criticism', 'critique'], verb: ['criticize'], adj: ['critical'], adv: ['critically'] },
  { noun: ['decision'], verb: ['decide'], adj: ['decisive', 'indecisive'], adv: ['decisively'] },
  { noun: ['definition'], verb: ['define'], adj: ['definite', 'definitive'], adv: ['definitely'] },
  { noun: ['dependence', 'independence'], verb: ['depend'], adj: ['dependent', 'independent'], adv: ['independently'] },
  { noun: ['description'], verb: ['describe'], adj: ['descriptive'], adv: ['descriptively'] },
  { noun: ['development', 'developer'], verb: ['develop'], adj: ['developing', 'developed'], adv: [] },
  { noun: ['difference'], verb: ['differ', 'differentiate'], adj: ['different'], adv: ['differently'] },
  { noun: ['direction', 'director'], verb: ['direct'], adj: ['direct', 'indirect'], adv: ['directly'] },
  { noun: ['distinction'], verb: ['distinguish'], adj: ['distinct', 'distinctive'], adv: ['distinctly'] },
  { noun: ['distribution', 'distributor'], verb: ['distribute'], adj: ['distributive'], adv: [] },
  { noun: ['economy', 'economist', 'economics'], verb: ['economize'], adj: ['economic', 'economical'], adv: ['economically'] },
  { noun: ['education', 'educator'], verb: ['educate'], adj: ['educational', 'educated'], adv: ['educationally'] },
  { noun: ['effect', 'effectiveness'], verb: ['effect'], adj: ['effective', 'ineffective'], adv: ['effectively'] },
  { noun: ['efficiency', 'inefficiency'], verb: [], adj: ['efficient', 'inefficient'], adv: ['efficiently'] },
  { noun: ['emphasis'], verb: ['emphasize'], adj: ['emphatic'], adv: ['emphatically'] },
  { noun: ['employment', 'employee', 'employer'], verb: ['employ'], adj: ['employable', 'unemployed'], adv: [] },
  { noun: ['encouragement'], verb: ['encourage', 'discourage'], adj: ['encouraging'], adv: ['encouragingly'] },
  { noun: ['environment', 'environmentalist'], verb: [], adj: ['environmental'], adv: ['environmentally'] },
  { noun: ['establishment'], verb: ['establish'], adj: ['established'], adv: [] },
  { noun: ['evaluation'], verb: ['evaluate'], adj: ['evaluative'], adv: [] },
  { noun: ['evidence'], verb: [], adj: ['evident'], adv: ['evidently'] },
  { noun: ['expansion'], verb: ['expand'], adj: ['expansive'], adv: ['expansively'] },
  { noun: ['expectation'], verb: ['expect'], adj: ['expected', 'unexpected'], adv: ['unexpectedly'] },
  { noun: ['explanation'], verb: ['explain'], adj: ['explanatory'], adv: [] },
  { noun: ['flexibility', 'inflexibility'], verb: ['flex'], adj: ['flexible', 'inflexible'], adv: ['flexibly'] },
  { noun: ['focus'], verb: ['focus'], adj: ['focused'], adv: [] },
  { noun: ['formality'], verb: ['formalize'], adj: ['formal', 'informal'], adv: ['formally'] },
  { noun: ['globe', 'globalization'], verb: ['globalize'], adj: ['global'], adv: ['globally'] },
  { noun: ['growth'], verb: ['grow'], adj: ['growing'], adv: [] },
  { noun: ['identification', 'identity'], verb: ['identify'], adj: ['identifiable'], adv: [] },
  { noun: ['imagination'], verb: ['imagine'], adj: ['imaginative', 'imaginary'], adv: ['imaginatively'] },
  { noun: ['impact'], verb: ['impact'], adj: ['impactful'], adv: [] },
  { noun: ['importance'], verb: [], adj: ['important', 'unimportant'], adv: ['importantly'] },
  { noun: ['improvement'], verb: ['improve'], adj: ['improved'], adv: [] },
  { noun: ['inclusion'], verb: ['include'], adj: ['inclusive'], adv: ['inclusively'] },
  { noun: ['increase'], verb: ['increase'], adj: ['increasing'], adv: ['increasingly'] },
  { noun: ['indication', 'indicator'], verb: ['indicate'], adj: ['indicative'], adv: [] },
  { noun: ['information'], verb: ['inform'], adj: ['informative', 'informed'], adv: ['informatively'] },
  { noun: ['innovation', 'innovator'], verb: ['innovate'], adj: ['innovative'], adv: ['innovatively'] },
  { noun: ['inspiration'], verb: ['inspire'], adj: ['inspiring', 'inspirational'], adv: [] },
  { noun: ['integration'], verb: ['integrate'], adj: ['integrated'], adv: [] },
  { noun: ['investment', 'investor'], verb: ['invest'], adj: ['invested'], adv: [] },
  { noun: ['involvement'], verb: ['involve'], adj: ['involved'], adv: [] },
  { noun: ['management', 'manager'], verb: ['manage'], adj: ['manageable', 'managerial'], adv: [] },
  { noun: ['motivation'], verb: ['motivate'], adj: ['motivated', 'motivational'], adv: [] },
  { noun: ['necessity'], verb: ['necessitate'], adj: ['necessary', 'unnecessary'], adv: ['necessarily'] },
  { noun: ['observation', 'observer'], verb: ['observe'], adj: ['observant', 'observable'], adv: [] },
  { noun: ['operation', 'operator'], verb: ['operate'], adj: ['operational'], adv: ['operationally'] },
  { noun: ['organization', 'organizer'], verb: ['organize'], adj: ['organizational', 'organized'], adv: [] },
  { noun: ['participation', 'participant'], verb: ['participate'], adj: ['participatory'], adv: [] },
  { noun: ['performance', 'performer'], verb: ['perform'], adj: [], adv: [] },
  { noun: ['persistence'], verb: ['persist'], adj: ['persistent'], adv: ['persistently'] },
  { noun: ['prediction'], verb: ['predict'], adj: ['predictable', 'unpredictable'], adv: ['predictably'] },
  { noun: ['preference'], verb: ['prefer'], adj: ['preferable', 'preferred'], adv: ['preferably'] },
  { noun: ['preparation'], verb: ['prepare'], adj: ['prepared', 'preparatory'], adv: [] },
  { noun: ['prevention'], verb: ['prevent'], adj: ['preventive', 'preventable'], adv: [] },
  { noun: ['priority'], verb: ['prioritize'], adj: ['prior'], adv: [] },
  { noun: ['production', 'productivity', 'producer'], verb: ['produce'], adj: ['productive'], adv: ['productively'] },
  { noun: ['promotion', 'promoter'], verb: ['promote'], adj: ['promotional'], adv: [] },
  { noun: ['protection', 'protector'], verb: ['protect'], adj: ['protective'], adv: ['protectively'] },
  { noun: ['provision', 'provider'], verb: ['provide'], adj: [], adv: [] },
  { noun: ['recognition'], verb: ['recognize'], adj: ['recognizable'], adv: ['recognizably'] },
  { noun: ['reduction'], verb: ['reduce'], adj: ['reduced'], adv: [] },
  { noun: ['reflection'], verb: ['reflect'], adj: ['reflective'], adv: ['reflectively'] },
  { noun: ['regulation', 'regulator'], verb: ['regulate'], adj: ['regulatory'], adv: [] },
  { noun: ['reliability', 'reliance'], verb: ['rely'], adj: ['reliable', 'unreliable'], adv: ['reliably'] },
  { noun: ['requirement'], verb: ['require'], adj: ['required'], adv: [] },
  { noun: ['research', 'researcher'], verb: ['research'], adj: [], adv: [] },
  { noun: ['resolution'], verb: ['resolve'], adj: ['resolute'], adv: ['resolutely'] },
  { noun: ['response', 'responsiveness'], verb: ['respond'], adj: ['responsive'], adv: ['responsively'] },
  { noun: ['responsibility'], verb: [], adj: ['responsible', 'irresponsible'], adv: ['responsibly'] },
  { noun: ['selection'], verb: ['select'], adj: ['selective'], adv: ['selectively'] },
  { noun: ['significance', 'insignificance'], verb: ['signify'], adj: ['significant', 'insignificant'], adv: ['significantly'] },
  { noun: ['simplicity'], verb: ['simplify'], adj: ['simple'], adv: ['simply'] },
  { noun: ['solution'], verb: ['solve'], adj: ['solvable'], adv: [] },
  { noun: ['stability', 'instability'], verb: ['stabilize'], adj: ['stable', 'unstable'], adv: [] },
  { noun: ['strategy', 'strategist'], verb: ['strategize'], adj: ['strategic'], adv: ['strategically'] },
  { noun: ['structure'], verb: ['structure'], adj: ['structural', 'structured'], adv: ['structurally'] },
  { noun: ['success'], verb: ['succeed'], adj: ['successful', 'unsuccessful'], adv: ['successfully'] },
  { noun: ['sustainability'], verb: ['sustain'], adj: ['sustainable', 'unsustainable'], adv: ['sustainably'] },
  { noun: ['system'], verb: ['systematize'], adj: ['systematic'], adv: ['systematically'] },
  { noun: ['theory', 'theorist'], verb: ['theorize'], adj: ['theoretical'], adv: ['theoretically'] },
  { noun: ['transformation'], verb: ['transform'], adj: ['transformative'], adv: [] },
  { noun: ['understanding'], verb: ['understand'], adj: ['understandable'], adv: ['understandably'] },
  { noun: ['variation', 'variety'], verb: ['vary'], adj: ['various', 'variable'], adv: ['variably'] },
];

const POS_KEYS = ['noun', 'verb', 'adj', 'adv'];
const TRAILING_POS_RE = /\s*\(\s*(n|v|adj|adv|noun|verb|adjective|adverb|prep|conj|pron|phrase|idiom)\.?[^)]*\)\s*$/i;

// Reverse index mapping normalized word -> { family, pos }
const FAMILY_INDEX = new Map();
for (const family of WORD_FAMILY_TABLE) {
  for (const posKey of POS_KEYS) {
    for (const word of family[posKey]) {
      const norm = normalizeUkUsSpelling(word);
      if (norm && !FAMILY_INDEX.has(norm)) {
        FAMILY_INDEX.set(norm, family);
      }
    }
  }
}

function mapRawPosTag(rawTag) {
  const t = String(rawTag || '').trim().toLowerCase().replace(/\.$/, '');
  if (t === 'n' || t === 'noun') return 'noun';
  if (t === 'v' || t === 'verb') return 'verb';
  if (t === 'adj' || t === 'adjective') return 'adj';
  if (t === 'adv' || t === 'adverb') return 'adv';
  return 'other';
}

function parseEntryTerm(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  const m = str.match(TRAILING_POS_RE);
  if (m) {
    const clean = str.replace(TRAILING_POS_RE, '').trim();
    return clean ? { word: clean, pos: mapRawPosTag(m[1]) } : null;
  }
  return { word: str, pos: null };
}

function inferPosFromTable(word) {
  const norm = normalizeUkUsSpelling(word);
  const fam = FAMILY_INDEX.get(norm);
  if (!fam) return 'other';
  for (const posKey of POS_KEYS) {
    if (fam[posKey].some((item) => normalizeUkUsSpelling(item) === norm)) {
      return posKey;
    }
  }
  return 'other';
}

/**
 * Extracts a grouped word family ({ noun, verb, adj, adv, other, total })
 * from explicit dictionary fields + the verified academic word family table.
 */
export function extractWordFamily(entry) {
  const result = { noun: [], verb: [], adj: [], adv: [], other: [], total: 0 };
  if (!entry || typeof entry !== 'object') return result;

  const seen = new Set();
  const pushWord = (posKey, rawWord) => {
    const clean = String(rawWord || '').trim();
    if (!clean) return;
    const key = `${posKey}:${clean.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    result[posKey].push(clean);
  };

  // 1. Add verified academic word family members if headword matches table
  const headword = String(entry.word || '').trim();
  if (headword) {
    const family = FAMILY_INDEX.get(normalizeUkUsSpelling(headword));
    if (family) {
      for (const posKey of POS_KEYS) {
        for (const w of family[posKey]) {
          pushWord(posKey, w);
        }
      }
    }
  }

  // 2. Merge explicit fields from dictionary response (derivatives / word_family / related)
  const sources = [];
  if (Array.isArray(entry.word_family)) sources.push(...entry.word_family);
  if (Array.isArray(entry.derivatives)) sources.push(...entry.derivatives);
  if (Array.isArray(entry.related)) sources.push(...entry.related);

  for (const item of sources) {
    if (typeof item === 'string') {
      const parsed = parseEntryTerm(item);
      if (!parsed) continue;
      const posKey = parsed.pos || inferPosFromTable(parsed.word);
      pushWord(posKey, parsed.word);
    } else if (item && typeof item === 'object' && item.word) {
      const parsed = parseEntryTerm(item.word);
      if (!parsed) continue;
      const posKey = item.pos ? mapRawPosTag(item.pos) : (parsed.pos || inferPosFromTable(parsed.word));
      pushWord(posKey, parsed.word);
    }
  }

  result.total = result.noun.length + result.verb.length + result.adj.length + result.adv.length + result.other.length;
  return result;
}

function normalizeIpaString(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  const startsWithSlash = s.startsWith('/');
  const endsWithSlash = s.endsWith('/');
  if ((startsWithSlash && !endsWithSlash) || (!startsWithSlash && endsWithSlash)) {
    const inner = s.replace(/^\/+|\/+$/g, '').trim();
    if (!inner) return '';
    s = `/${inner}/`;
  }
  if (s === '/ˈðə/' || s === '/ðˈə/') {
    s = '/ðə/';
  }
  return s;
}

/**
 * Extracts distinct UK & US IPA strings and a concise Vietnamese contrast note
 * when US and UK pronunciation or spelling differs.
 */
export function extractDualIpa(entry, queryTerm = '') {
  if (!entry || typeof entry !== 'object') {
    return { uk: '', us: '', hasDistinctPair: false, contrastNoteVi: '' };
  }

  const uk = normalizeIpaString(entry.ipa_uk || entry.ipa);
  const us = normalizeIpaString(entry.ipa_us || entry.ipa);
  const hasDistinctPair = Boolean(uk && us && uk !== us);

  const notes = [];
  if (hasDistinctPair) {
    if (uk.includes('(r)') && !us.includes('(r)')) {
      notes.push('Anh-Mỹ bật rõ âm /r/ cuối');
    } else if (uk.includes('ɒ') && us.includes('ɑ')) {
      notes.push('Anh-Anh /ɒ/ tròn môi → Anh-Mỹ /ɑː/ mở rộng');
    } else if (uk.includes('əʊ') && us.includes('oʊ')) {
      notes.push('Anh-Anh /əʊ/ → Anh-Mỹ /oʊ/');
    } else if (uk.includes('ɑː') && us.includes('æ')) {
      notes.push('Anh-Anh /ɑː/ sâu → Anh-Mỹ /æ/ rộng ngang');
    } else if (uk.includes('t') && (us.includes('t̬') || us.includes('ɾ'))) {
      notes.push('Anh-Mỹ vỗ nhẹ âm /t/ giữa nguyên âm');
    } else {
      notes.push('Anh-Anh và Anh-Mỹ có khác biệt nguyên âm hoặc trọng âm');
    }
  }

  if (queryTerm && entry.word && isUsUkVariant(queryTerm, entry.word)) {
    notes.push(`Biến thể chính tả Anh–Mỹ: ${queryTerm} ↔ ${entry.word}`);
  }

  return {
    uk,
    us,
    hasDistinctPair,
    contrastNoteVi: notes.join(' · '),
  };
}
