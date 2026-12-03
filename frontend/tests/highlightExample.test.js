import test from 'node:test';
import assert from 'node:assert/strict';
import { highlightExample } from '../src/services/highlightExample.js';

test('highlightExample highlights exact headword matches', () => {
  const segs = highlightExample('Living abroad was a very positive experience for me.', 'positive (adj)');
  assert.deepEqual(
    segs.filter((s) => s.highlight).map((s) => s.text),
    ['positive']
  );
  assert.equal(segs.map((s) => s.text).join(''), 'Living abroad was a very positive experience for me.');
});

test('highlightExample handles plurals, verb inflections, and irregular forms', () => {
  assert.deepEqual(
    highlightExample('She went to the park with her children.', 'go').filter((s) => s.highlight).map((s) => s.text),
    ['went']
  );
  assert.deepEqual(
    highlightExample('She went to the park with her children.', 'child').filter((s) => s.highlight).map((s) => s.text),
    ['children']
  );
  assert.deepEqual(
    highlightExample('Our clients always appreciate clear updates.', 'client').filter((s) => s.highlight).map((s) => s.text),
    ['clients']
  );
  assert.deepEqual(
    highlightExample('They abandoned the plan quickly.', 'abandon').filter((s) => s.highlight).map((s) => s.text),
    ['abandoned']
  );
});

test('highlightExample NEVER highlights unrelated substrings (client inside clientele)', () => {
  const segs = highlightExample('Their clientele grew rapidly this year.', 'client');
  assert.deepEqual(segs.filter((s) => s.highlight), []);
});
