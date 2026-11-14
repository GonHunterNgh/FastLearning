import test from 'node:test';
import assert from 'node:assert/strict';
import * as sync from '../src/services/syncDiff.js';
test('three way merge preserves remote import and local edit', () => {
  assert.equal(typeof sync.mergeCloudChanges, 'function');
  const base = {sets:[{id:'s',title:'S',cards:[{id:'a',term:'A'}]}],folders:[]};
  const local = {sets:[{id:'s',title:'S',cards:[{id:'a',term:'edited'}]}],folders:[]};
  const remote = {sets:[{id:'s',title:'S',cards:[{id:'a',term:'A'},{id:'b',term:'B'}]}],folders:[]};
  const merged = sync.mergeCloudChanges(sync.snapshotFromCloudData(base),local,remote);
  assert.deepEqual(merged.sets[0].cards,[{id:'a',term:'edited'},{id:'b',term:'B'}]);
});
test('intentional deletion after seeing a card is respected', () => {
  assert.equal(typeof sync.mergeCloudChanges, 'function');
  const base = {sets:[{id:'s',title:'S',cards:[{id:'a',term:'A'},{id:'b',term:'B'}]}],folders:[]};
  const local = {sets:[{id:'s',title:'S',cards:[{id:'a',term:'A'}]}],folders:[]};
  assert.equal(sync.mergeCloudChanges(sync.snapshotFromCloudData(base),local,base).sets[0].cards.length,1);
});
test('divergent edits are surfaced as conflict, not overwritten', () => {
  assert.equal(typeof sync.mergeCloudChanges, 'function');
  const state = term => ({sets:[{id:'s',title:'S',cards:[{id:'a',term}]}],folders:[]});
  assert.throws(()=>sync.mergeCloudChanges(sync.snapshotFromCloudData(state('base')),state('local'),state('remote')),/xung đột/);
});

test('B17: 3-way merge preserves both remote new set and local new set', () => {
  const base = { sets: [{ id: 's1', cards: [{ id: 'c1', term: 'A' }] }], folders: [] };
  const local = { sets: [{ id: 's1', cards: [{ id: 'c1', term: 'A' }] }, { id: 's-local', cards: [{ id: 'c2', term: 'Local' }] }], folders: [] };
  const remote = { sets: [{ id: 's1', cards: [{ id: 'c1', term: 'A' }] }, { id: 's-remote', cards: [{ id: 'c3', term: 'Remote' }] }], folders: [] };
  const merged = sync.mergeCloudChanges(sync.snapshotFromCloudData(base), local, remote);
  const ids = merged.sets.map((s) => s.id).sort();
  assert.deepEqual(ids, ['s-local', 's-remote', 's1']);
});
