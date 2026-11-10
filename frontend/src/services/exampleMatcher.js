import { parseCardTerm, cleanTextForTTS } from './termParser.js';
import { getSets } from './storage.js';
import { DEFAULT_GUEST_SETS, ALL_TEST_SETS } from './defaultSetsData.js';

/**
 * Escapes string for regular expression
 */
function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a regex pattern to match a word and its common inflectional forms (s, es, ed, d, ing)
 * while respecting word boundaries so "car" doesn't falsely match "carpet".
 */
export function buildWordMatcherRegex(word) {
  const clean = (word || '').toLowerCase().trim();
  if (!clean || clean.length < 2) return null;

  const escaped = escapeRegExp(clean);

  // If word ends with 'e' (e.g. "explore"), match "explore", "explores", "explored", "exploring"
  if (clean.length > 3 && clean.endsWith('e')) {
    const stem = escapeRegExp(clean.slice(0, -1));
    return new RegExp(`\\b(?:${escaped}|${stem}(?:es|ed|ing))\\b`, 'i');
  }

  // If word ends with consonant + 'y' (e.g. "study", "rely"), match "study", "studies", "studied", "studying"
  if (clean.length > 3 && clean.endsWith('y') && !/[aeiou]y$/i.test(clean)) {
    const stem = escapeRegExp(clean.slice(0, -1));
    return new RegExp(`\\b(?:${escaped}|${stem}(?:ies|ied|ying))\\b`, 'i');
  }

  // General regular inflections: word, words, word's, worded, wording
  return new RegExp(`\\b${escaped}(?:'s|s|es|ed|d|ing)?\\b`, 'i');
}

/**
 * Finds existing example sentences across all available study sets where the given word appears.
 *
 * @param {string} rawWord - The vocabulary term being created/edited (e.g. "unknown", "region")
 * @param {Array} [customSets] - Optional list of study sets to search in (defaults to getSets() + defaults)
 * @param {string} [targetPos] - Optional POS filter or preference (e.g. "n", "v", "adj")
 * @returns {Array<Object>} List of matched examples sorted by quality/relevance
 */
function asStr(value) {
  return typeof value === 'string' ? value : '';
}

// pos co the bi luu lech kieu (object {tag,label,full} thay vi string) o du lieu import cu.
function normalizePos(pos, fallbackTag) {
  if (typeof pos === 'string') return pos;
  if (pos && typeof pos === 'object' && typeof pos.tag === 'string') return pos.tag;
  return typeof fallbackTag === 'string' ? fallbackTag : '';
}

export function findExistingExamples(rawWord, customSets = null, targetPos = null) {
  const clean = cleanTextForTTS(rawWord || '').toLowerCase().trim();
  if (!clean || clean.length < 2) return [];

  const regex = buildWordMatcherRegex(clean);
  if (!regex) return [];
  try {

  // Gather all available sets: customSets or getSets() fallback
  let sets = [];
  if (Array.isArray(customSets) && customSets.length > 0) {
    sets = customSets;
  } else {
    try {
      sets = getSets() || [];
    } catch {
      sets = [];
    }
  }

  // Also combine default sets if not already present
  const existingSetIds = new Set(sets.map((s) => s?.id).filter(Boolean));
  const fallbackSets = [...DEFAULT_GUEST_SETS, ...ALL_TEST_SETS];
  for (const fs of fallbackSets) {
    if (fs?.id && !existingSetIds.has(fs.id)) {
      sets.push(fs);
      existingSetIds.add(fs.id);
    }
  }

  const results = [];
  const seenSentences = new Set();

  for (const set of sets) {
    if (!set || !Array.isArray(set.cards)) continue;

    for (const card of set.cards) {
      if (!card) continue;

      const parsed = parseCardTerm(asStr(card.term));
      const exampleEn = (asStr(card.example) || asStr(parsed.exampleText)).trim();
      if (!exampleEn) continue;

      // Normalize sentence for deduplication
      const normSentence = exampleEn.toLowerCase().replace(/\s+/g, ' ');
      if (seenSentences.has(normSentence)) continue;

      // Test if target word is inside this example sentence
      if (regex.test(exampleEn)) {
        seenSentences.add(normSentence);

        // Find the matched token in the sentence
        const match = exampleEn.match(regex);
        const matchedToken = match ? match[0] : clean;

        const exampleVi = asStr(card.example_vi).trim();
        const cardPos = normalizePos(card.pos, parsed.pos?.tag);

        // Calculate relevance score
        let score = 0;
        if (exampleVi) score += 5; // Has Vietnamese translation
        if (matchedToken.toLowerCase() === clean) score += 3; // Exact base form match
        if (targetPos && cardPos && targetPos.toLowerCase() === cardPos.toLowerCase()) {
          score += 2; // POS alignment
        }

        results.push({
          en: exampleEn,
          vi: exampleVi,
          fromTerm: parsed.cleanWord || asStr(card.term),
          fromSet: asStr(set.title) || 'Bộ từ mẫu',
          pos: cardPos,
          matchedWord: matchedToken,
          score,
        });
      }
    }
  }

  // Sort by highest score first, then shorter, more concise sentences
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.en.length - b.en.length;
  });

  // Limit to top 4 highest quality examples
  return results.slice(0, 4);
  } catch (e) {
    // Mot the du lieu loi kieu khong bao gio duoc lam sap giao dien nhap tu.
    return [];
  }
}
