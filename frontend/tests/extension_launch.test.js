import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExtensionLaunch} from '../src/services/extensionLaunch.js';
import {sanitizeSetsData} from '../src/services/storage.js';
test('extension intents distinguish free study and today modal',()=>{
  assert.deepEqual(parseExtensionLaunch('?review=today&source=extension'),{kind:'today'});
  assert.deepEqual(parseExtensionLaunch('?open_set=s1&study=all&source=extension'),{kind:'set',setId:'s1',scope:'all'});
  assert.equal(parseExtensionLaunch('?source=extension&review=unknown'),null);
  assert.equal(parseExtensionLaunch('?open_set=s1'),null);
});
test('sample edits are never replaced with the original 15-card template',()=>{
  const cards=[{id:'custom',term:'hello',definition:'edited'}];
  const {sanitized}=sanitizeSetsData([{id:'set-kokoro-trial',title:'My sample',cards}]);
  assert.equal(sanitized[0].title,'My sample');assert.deepEqual(sanitized[0].cards,cards);
});
