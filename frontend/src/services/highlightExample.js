import { lemmaCandidates } from '../../../shared/linguistics.js';

function cleanTargetTerm(rawTerm) {
  return String(rawTerm || '')
    .split(/\r?\n/)[0]
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\/[^/\n]+\//g, '')
    .trim()
    .toLowerCase();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Splits an English example sentence into `{ text, highlight }` segments so React can
 * bold + gold-underline every occurrence of the target headword (including inflections
 * and irregular forms like go -> went, child -> children) without matching substrings
 * inside unrelated words (e.g. "client" must NOT highlight "clientele").
 */
export function highlightExample(sentence, rawTerm) {
  const src = String(sentence || '');
  if (!src) return [];

  const target = cleanTargetTerm(rawTerm);
  if (!target) return [{ text: src, highlight: false }];

  // Multi-word phrase: match phrase boundaries (with simple inflection on first verb word)
  if (/\s+/.test(target)) {
    const words = target.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      const phraseRe = new RegExp(
        `\\b(${words.map(escapeRegExp).join('\\s+')})\\b`,
        'gi'
      );
      const segments = [];
      let lastIndex = 0;
      let m;
      while ((m = phraseRe.exec(src)) !== null) {
        if (m.index > lastIndex) {
          segments.push({ text: src.slice(lastIndex, m.index), highlight: false });
        }
        segments.push({ text: m[0], highlight: true });
        lastIndex = m.index + m[0].length;
      }
      if (segments.length > 0) {
        if (lastIndex < src.length) {
          segments.push({ text: src.slice(lastIndex), highlight: false });
        }
        return segments;
      }
    }
  }

  // Single-word match via word tokenization + lemmaCandidates (handles -s/-es/-ed/-ing/-er/-est & irregulars)
  const targetLemmas = new Set([target, ...lemmaCandidates(target)]);
  const tokenRe = /[A-Za-z]+(?:'[A-Za-z]+)?/g;
  const segments = [];
  let lastIndex = 0;
  let match;

  while ((match = tokenRe.exec(src)) !== null) {
    const token = match[0];
    const tokenLower = token.toLowerCase();
    const baseToken = tokenLower.replace(/'s$/, '');
    let isMatch = targetLemmas.has(tokenLower) || targetLemmas.has(baseToken);
    if (!isMatch) {
      const cands = lemmaCandidates(baseToken);
      for (const c of cands) {
        if (targetLemmas.has(c)) {
          isMatch = true;
          break;
        }
      }
    }
    if (isMatch) {
      if (match.index > lastIndex) {
        segments.push({ text: src.slice(lastIndex, match.index), highlight: false });
      }
      segments.push({ text: token, highlight: true });
      lastIndex = match.index + token.length;
    }
  }

  if (lastIndex === 0) {
    return [{ text: src, highlight: false }];
  }
  if (lastIndex < src.length) {
    segments.push({ text: src.slice(lastIndex), highlight: false });
  }
  return segments;
}
