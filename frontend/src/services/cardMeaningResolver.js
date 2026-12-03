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
  const rawMeaningVi = String(card.meaningVi ?? card.meaning_vi ?? card.definition ?? '').trim();
  const rawMeaningEn = String(card.meaningEn ?? card.meaning_en ?? '').trim();
  const parsedDef = rawMeaningVi ? parseDefinitionContent(rawMeaningVi, card.term || '') : null;
  const cleanDetailVi = String(parsedDef?.cleanDef || rawMeaningVi).trim();

  const hasShort = Boolean(shortVi);
  const mainMeaning = hasShort ? shortVi : (cleanDetailVi || rawMeaningEn || '');
  const normMain = normalizeMeaningForCompare(mainMeaning);
  const normDetailVi = normalizeMeaningForCompare(cleanDetailVi);
  const normDetailEn = normalizeMeaningForCompare(rawMeaningEn);

  const showDetailVi = Boolean(hasShort && cleanDetailVi && normDetailVi !== normMain);
  const showDetailEn = Boolean(rawMeaningEn && normDetailEn !== normMain);

  return {
    mainMeaning,
    shortVi,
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
