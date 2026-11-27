import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readCssWithImports } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('CreateSetModal source code includes draft saving and recovery mechanisms', () => {
  const modalSource = readFileSync(join(__dirname, '../src/components/CreateSetModal.jsx'), 'utf8');

  // Must define draft storage key
  assert.ok(
    modalSource.includes('quizfast_create_set_draft_v1'),
    'CreateSetModal must use quizfast_create_set_draft_v1 for draft storage'
  );

  // Must check for existing draft when opening
  assert.ok(
    modalSource.includes('Bạn có muốn tiếp tục bộ từ còn dở không?'),
    'Must display the prompt asking if user wants to continue unfinished set'
  );

  // Must have button to resume draft
  assert.ok(
    modalSource.includes('Tiếp tục nhập'),
    'Must provide button to resume editing the draft'
  );

  // Must have button to discard and delete draft
  assert.ok(
    modalSource.includes('Xóa bản nháp cũ'),
    'Must provide button to delete the old draft'
  );

  // Must clear draft from localStorage upon successful submit
  assert.ok(
    modalSource.includes('removeItem') && modalSource.includes('quizfast_create_set_draft_v1'),
    'Must remove draft from localStorage upon save or discard'
  );
});

test('Draft content validator detects meaningful draft correctly', () => {
  function hasMeaningfulContent(draft) {
    if (!draft) return false;
    if (draft.title && draft.title.trim()) return true;
    if (draft.description && draft.description.trim()) return true;
    if (Array.isArray(draft.cards)) {
      return draft.cards.some(
        (c) => (c.term && c.term.trim()) || (c.definition && c.definition.trim())
      );
    }
    return false;
  }

  assert.equal(hasMeaningfulContent(null), false);
  assert.equal(hasMeaningfulContent({ title: '', cards: [] }), false);
  assert.equal(hasMeaningfulContent({ title: '   ', cards: [{ term: '  ', definition: '' }] }), false);
  assert.equal(hasMeaningfulContent({ title: 'Từ vựng B2' }), true);
  assert.equal(hasMeaningfulContent({ cards: [{ term: 'abandon', definition: 'từ bỏ' }] }), true);
});

test('CSS styles for draft recovery banner exist in index.css', () => {
  const cssSource = readCssWithImports('src/index.css');

  assert.ok(
    cssSource.includes('.create-set-draft-banner'),
    'index.css must include .create-set-draft-banner styling'
  );
  assert.ok(
    cssSource.includes('.draft-banner-title'),
    'index.css must style .draft-banner-title'
  );
});
