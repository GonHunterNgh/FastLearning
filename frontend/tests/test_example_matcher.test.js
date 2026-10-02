import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWordMatcherRegex,
  findExistingExamples,
} from '../src/services/exampleMatcher.js';

test('buildWordMatcherRegex: exact and boundary tests', () => {
  const regex = buildWordMatcherRegex('car');
  assert.ok(regex.test('He drives a car.'));
  assert.ok(regex.test('The cars are parked outside.'));
  assert.ok(!regex.test('She bought a red carpet.'));
  assert.ok(!regex.test('He has a scar on his face.'));
});

test('buildWordMatcherRegex: handles verbs ending in e (explore -> exploring/explored)', () => {
  const regex = buildWordMatcherRegex('explore');
  assert.ok(regex.test('They explore the world.'));
  assert.ok(regex.test('They are exploring the world.'));
  assert.ok(regex.test('They explored the unknown regions.'));
});

test('buildWordMatcherRegex: handles words ending in y (study -> studies/studied)', () => {
  const regex = buildWordMatcherRegex('study');
  assert.ok(regex.test('She likes to study.'));
  assert.ok(regex.test('He studies biology.'));
  assert.ok(regex.test('They studied hard.'));
});

test('buildWordMatcherRegex: invalid or single-char inputs return null', () => {
  assert.equal(buildWordMatcherRegex(''), null);
  assert.equal(buildWordMatcherRegex('a'), null);
  assert.equal(buildWordMatcherRegex(null), null);
});

test('findExistingExamples: finds matching sentence from mock sets', () => {
  const mockSets = [
    {
      id: 'set-1',
      title: 'Bộ Khoa Học',
      cards: [
        {
          id: 'c1',
          term: 'explore (v)',
          example: 'They set out to explore the unknown regions of the world.',
          example_vi: 'Họ lên đường khám phá những vùng đất chưa từng được biết đến.',
        },
        {
          id: 'c2',
          term: 'novel (n)',
          example: 'This movie was adapted from a famous novel.',
          example_vi: 'Bộ phim này được chuyển thể từ một cuốn tiểu thuyết nổi tiếng.',
        },
      ],
    },
  ];

  // Search for "region" (singular matching "regions" in sentence)
  const matchesRegion = findExistingExamples('region', mockSets);
  assert.equal(matchesRegion.length, 1);
  assert.equal(matchesRegion[0].en, 'They set out to explore the unknown regions of the world.');
  assert.equal(matchesRegion[0].vi, 'Họ lên đường khám phá những vùng đất chưa từng được biết đến.');
  assert.equal(matchesRegion[0].fromTerm, 'explore');

  // Search for "novel"
  const matchesNovel = findExistingExamples('novel', mockSets);
  assert.equal(matchesNovel.length, 1);
  assert.equal(matchesNovel[0].en, 'This movie was adapted from a famous novel.');
  assert.equal(matchesNovel[0].vi, 'Bộ phim này được chuyển thể từ một cuốn tiểu thuyết nổi tiếng.');

  // Search for non-existent word
  const matchesNone = findExistingExamples('supercalifragilistic', mockSets);
  assert.equal(matchesNone.length, 0);
});

test('findExistingExamples: deduplicates identical sentences across sets and limits top results', () => {
  const mockSets = [
    {
      id: 'set-1',
      title: 'Bộ 1',
      cards: [
        {
          id: 'c1',
          term: 'knowledge',
          example: 'Knowledge is the key to unlocking true potential.',
          example_vi: 'Tri thức là chìa khóa mở ra tiềm năng thực sự.',
        },
      ],
    },
    {
      id: 'set-2',
      title: 'Bộ 2',
      cards: [
        {
          id: 'c2',
          term: 'potential',
          example: 'Knowledge is the key to unlocking true potential.',
          example_vi: 'Tri thức là chìa khóa mở ra tiềm năng thực sự.',
        },
      ],
    },
  ];

  const matches = findExistingExamples('potential', mockSets);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].en, 'Knowledge is the key to unlocking true potential.');
});
