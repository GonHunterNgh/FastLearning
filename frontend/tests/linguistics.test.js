import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  lemmaCandidates,
  normalizeUkUsSpelling,
  isUsUkVariant,
  synthesizeInflectionIpa,
  isHeteronym,
  hasVietnameseDiacritics,
} from '../../shared/linguistics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('shared/linguistics.js', () => {
  it('lemmatizes irregular and regular inflections', () => {
    assert.equal(lemmaCandidates('went')[0], 'go');
    assert.ok(lemmaCandidates('acquiring').includes('acquire'));
    assert.ok(lemmaCandidates('stopped').includes('stop'));
    assert.ok(lemmaCandidates('studies').includes('study'));
    assert.equal(lemmaCandidates('children')[0], 'child');
    // Must not generate invalid UK->US variants like four -> for
    assert.equal(lemmaCandidates('four').includes('for'), false);
    // -ve+s verbs must prioritize base verb before -ves -> -fe/-f
    const serves = lemmaCandidates('serves');
    assert.ok(serves.indexOf('serve') < serves.indexOf('serf'));
    const saves = lemmaCandidates('saves');
    assert.ok(saves.indexOf('save') < saves.indexOf('safe'));
    // Ambiguous 'bases' must keep regular 'base' ahead of 'basis'
    const bases = lemmaCandidates('bases');
    assert.equal(bases[0], 'bases');
    assert.ok(bases.indexOf('base') > 0);
    assert.ok(
      bases.indexOf('base') < bases.indexOf('basis'),
      'ambiguous "bases" must rank regular "base" ahead of irregular "basis"',
    );
    // Inflected UK->US words must produce US base lemmas without -our false positives
    assert.ok(lemmaCandidates('colours').includes('color'));
    assert.ok(lemmaCandidates('centres').includes('center'));
    assert.ok(lemmaCandidates('organised').includes('organize'));
    assert.equal(lemmaCandidates('flours').includes('flors'), false);
    assert.equal(lemmaCandidates('contours').includes('contors'), false);
  });

  it('normalizes and detects UK/US spelling variants', () => {
    assert.equal(normalizeUkUsSpelling('colour'), normalizeUkUsSpelling('color'));
    assert.equal(normalizeUkUsSpelling('organise'), normalizeUkUsSpelling('organize'));
    assert.equal(isUsUkVariant('colour', 'color'), true);
    assert.equal(isUsUkVariant('centre', 'center'), true);
    assert.equal(isUsUkVariant('book', 'book'), false);
  });

  it('synthesizes inflectional IPA for -s/-ed/-ing and irregulars', () => {
    assert.equal(synthesizeInflectionIpa('do', 'does', '/duː/'), '/dʌz/');
    assert.equal(synthesizeInflectionIpa('say', 'says', '/seɪ/'), '/sez/');
    assert.equal(synthesizeInflectionIpa('watch', 'watches', '/wɒtʃ/'), '/ˈwɒtʃɪz/');
    assert.equal(synthesizeInflectionIpa('walk', 'walked', '/wɔːk/'), '/wɔːkt/');
    assert.equal(synthesizeInflectionIpa('play', 'playing', '/pleɪ/'), '/ˈpleɪɪŋ/');
  });

  it('recognizes heteronyms and Vietnamese diacritics', () => {
    assert.equal(isHeteronym('record'), true);
    assert.equal(isHeteronym('present'), true);
    assert.equal(isHeteronym('banana'), false);
    assert.equal(hasVietnameseDiacritics('từ điển'), true);
    assert.equal(hasVietnameseDiacritics('xin chào'), true);
    assert.equal(hasVietnameseDiacritics('sách'), true);
    assert.equal(hasVietnameseDiacritics('bé'), true);
    assert.equal(hasVietnameseDiacritics('xé'), true);
    assert.equal(hasVietnameseDiacritics('café'), false);
    assert.equal(hasVietnameseDiacritics('résumé'), false);
    assert.equal(hasVietnameseDiacritics('déjà vu'), false);
    assert.equal(hasVietnameseDiacritics('café au lait'), false);
    assert.equal(hasVietnameseDiacritics('résumé writing'), false);
    assert.equal(hasVietnameseDiacritics('quán café'), true);
    assert.equal(hasVietnameseDiacritics('dictionary'), false);
  });

  it('extension background.js WordBank mapper returns full word contract (mode, term, lemma, posTag, posLabel)', () => {
    const bgSrc = fs.readFileSync(path.resolve(__dirname, '../../extension/src/background.js'), 'utf8');
    assert.match(bgSrc, /function mapQuizFastDictEntry\(/);
    assert.match(bgSrc, /mode:\s*'word'/);
    assert.match(bgSrc, /term:\s*rawText/);
    assert.match(bgSrc, /lemma,/);
    assert.match(bgSrc, /posTag,/);
    assert.match(bgSrc, /posLabel:\s*QF_POS_VI_LABELS\[posTag\]/);
  });

  it('frontend/index.html inline auth guard allows unauthenticated guests on /tu-dien', () => {
    const htmlSrc = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    assert.match(htmlSrc, /pathname === '\/tu-dien'/);
    assert.match(htmlSrc, /pathname\.startsWith\('\/tu-dien\/'\)/);
  });
});
