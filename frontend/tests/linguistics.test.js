import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lemmaCandidates,
  normalizeUkUsSpelling,
  isUsUkVariant,
  synthesizeInflectionIpa,
  isHeteronym,
  hasVietnameseDiacritics,
} from '../../shared/linguistics.js';

describe('shared/linguistics.js', () => {
  it('lemmatizes irregular and regular inflections', () => {
    assert.equal(lemmaCandidates('went')[0], 'go');
    assert.ok(lemmaCandidates('acquiring').includes('acquire'));
    assert.ok(lemmaCandidates('stopped').includes('stop'));
    assert.ok(lemmaCandidates('studies').includes('study'));
    assert.equal(lemmaCandidates('children')[0], 'child');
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
    assert.equal(hasVietnameseDiacritics('dictionary'), false);
  });
});
