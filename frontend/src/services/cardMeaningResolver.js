import { parseDefinitionContent } from './termParser.js';

/**
 * Normalize a meaning string for equality checks (deduplicating MAIN vs VI row).
 */
export function normalizeMeaningForCompare(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[.,;:!?'"“”‘’()[\]\-\s]+|[.,;:!?'"“”‘’()[\]\-\s]+$/g, '')
    .toLowerCase();
}

/**
 * Single Source of Truth for resolving a vocabulary card's 3-layer meanings
 * across Flashcard (Card3DContainer), QuizMode (quizEngine), and SpellingMode.
 *
 * Invariants:
 * 1. When `shortMeaningVi` / `short_meaning_vi` exists:
 *    - `mainMeaning` = short Vietnamese meaning (1-4 words).
 *    - `showDetailVi` = true ONLY when `detailVi` is non-empty AND distinct from `mainMeaning` after normalize.
 * 2. When `shortMeaningVi` is missing (legacy user cards / Quizlet imports):
 *    - `mainMeaning` = parsed `definition` (or `meaningEn` fallback).
 *    - `showDetailVi` = false (NEVER duplicate the same text in both MAIN and VI rows).
 * 3. `showDetailEn` = true ONLY when `meaningEn` is non-empty AND distinct from `mainMeaning`.
 */
export function resolveCardMeanings(card) {
  if (!card || typeof card !== 'object') {
    return {
      mainMeaning: '',
      shortVi: '',
      detailVi: '',
      detailEn: '',
      showDetailVi: false,
      showDetailEn: false,
      parsedDef: null,
    };
  }

  const shortVi = String(card.shortMeaningVi ?? card.short_meaning_vi ?? '').trim();
  const rawDefField = String(card.definition ?? '').trim();
  const rawMeaningViField = String(card.meaningVi ?? card.meaning_vi ?? '').trim();
  const rawMeaningEn = String(card.meaningEn ?? card.meaning_en ?? '').trim();

  // For personal / forked cards (!isLibraryCard): if user edited `definition` away from
  // the original `meaningVi` (or `shortMeaningVi`), treat `definition` as the canonical meaning
  // so stale forked metadata never overrides user edits.
  const isPersonalEdited =
    !card.isLibraryCard &&
    Boolean(rawDefField) &&
    Boolean(rawMeaningViField) &&
    normalizeMeaningForCompare(rawDefField) !== normalizeMeaningForCompare(rawMeaningViField);

  const effectiveShortVi = isPersonalEdited ? '' : shortVi;
  const rawMeaningVi = isPersonalEdited ? rawDefField : (rawMeaningViField || rawDefField);
  const parsedDef = rawMeaningVi ? parseDefinitionContent(rawMeaningVi, card.term || '') : null;

  // Guard against parseDefinitionContent falling back to headword (raw or cleaned) or
  // leaving behind a trivial numbering token (e.g. "1.") when definition is an English-only
  // sentence such as:
  //   { term: 'cat (n)', definition: 'A small domesticated animal.' }
  //   { term: 'cat /kæt/', definition: 'A small domesticated animal.' }
  //   { term: 'cat', definition: '1. A small domesticated animal.' }
  const fullRawTerm = String(card.term || '').trim();
  const rawTermFirstLine = fullRawTerm.split(/\r?\n/)[0].trim();
  const cleanHeadword = rawTermFirstLine
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\/[^/\n]+\//g, '')
    .trim();
  const parsedClean = String(parsedDef?.cleanDef || '').trim();
  const normParsedClean = normalizeMeaningForCompare(parsedClean);
  const normRawMeaningVi = normalizeMeaningForCompare(rawMeaningVi);
  const normFullRawTerm = normalizeMeaningForCompare(fullRawTerm);
  const normRawTerm = normalizeMeaningForCompare(rawTermFirstLine);
  const normCleanHeadword = normalizeMeaningForCompare(cleanHeadword);

  const isSyntheticTermFallback =
    Boolean(normParsedClean) &&
    ((Boolean(normCleanHeadword) &&
      normParsedClean === normCleanHeadword &&
      normRawMeaningVi !== normCleanHeadword) ||
      (Boolean(normRawTerm) &&
        normParsedClean === normRawTerm &&
        normRawMeaningVi !== normRawTerm) ||
      (Boolean(normFullRawTerm) &&
        normParsedClean === normFullRawTerm &&
        normRawMeaningVi !== normFullRawTerm));

  const isTrivialNumberingFallback =
    Boolean(parsedClean) &&
    /^(?:\d+[.)]?|[-–—•*.,:;()[\]]+)$/.test(parsedClean) &&
    parsedClean.length < rawMeaningVi.length;

  const cleanDetailVi = (
    isSyntheticTermFallback || isTrivialNumberingFallback
      ? rawMeaningVi
      : (parsedClean || rawMeaningVi)
  ).trim();

  const hasShort = Boolean(effectiveShortVi);
  const mainMeaning = hasShort ? effectiveShortVi : (cleanDetailVi || rawMeaningEn || '');
  const normMain = normalizeMeaningForCompare(mainMeaning);
  const normDetailVi = normalizeMeaningForCompare(cleanDetailVi);
  const normDetailEn = normalizeMeaningForCompare(rawMeaningEn);

  const showDetailVi = Boolean(hasShort && cleanDetailVi && normDetailVi !== normMain);
  const showDetailEn = Boolean(rawMeaningEn && normDetailEn !== normMain);

  return {
    mainMeaning,
    shortVi: effectiveShortVi,
    detailVi: showDetailVi ? cleanDetailVi : '',
    detailEn: showDetailEn ? rawMeaningEn : '',
    showDetailVi,
    showDetailEn,
    parsedDef,
  };
}

/**
 * Convenience helper for QuizMode / SpellingMode / compact lists.
 */
export function getPrimaryCardMeaning(card) {
  return resolveCardMeanings(card).mainMeaning;
}

/**
 * Build the updated card patch when saving from Quick Edit (LearnMode) or TermsList.
 * Only clears stale forked meaning metadata (`shortMeaningVi`, `meaningVi`) when the
 * user actually changed `definition`. No-op saves or IPA/example-only edits preserve
 * existing shortMeaningVi / meaningVi untouched.
 */
export function buildEditedCardPatch(prevCard, nextFields) {
  const prevDef = String(prevCard?.definition ?? '').trim();
  const nextDef = String(nextFields?.definition ?? '').trim();
  const didDefinitionChange = prevCard ? nextDef !== prevDef : true;
  if (!didDefinitionChange) {
    return { ...nextFields, definition: nextDef };
  }
  return {
    ...nextFields,
    definition: nextDef,
    shortMeaningVi: '',
    meaningVi: '',
  };
}
