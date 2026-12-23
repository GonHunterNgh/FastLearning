import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCombinedTest, gradeCombinedTest } from '../src/services/combinedTestEngine.js';

const SAMPLE_CARDS = Array.from({ length: 12 }, (_, i) => ({
  id: `c${i + 1}`,
  term: `word${i + 1} (n)`,
  definition: `nghĩa số ${i + 1}`,
}));

test('generateCombinedTest distributes questions across all 4 enabled types', () => {
  const paper = generateCombinedTest(SAMPLE_CARDS, {
    questionCount: 12,
    answerWith: 'both',
    types: { trueFalse: true, multipleChoice: true, matching: true, written: true },
  });
  assert.equal(paper.totalQuestions, 12);
  assert.equal(paper.sections.trueFalse.length, 3);
  assert.equal(paper.sections.multipleChoice.length, 3);
  assert.equal(paper.sections.matching.length, 3);
  assert.equal(paper.sections.written.length, 3);
});

test('gradeCombinedTest accurately scores all 4 question sections', () => {
  const paper = generateCombinedTest(SAMPLE_CARDS, {
    questionCount: 8,
    answerWith: 'definition',
    types: { trueFalse: true, multipleChoice: true, matching: true, written: true },
  });
  const answers = {};
  paper.sections.trueFalse.forEach((q) => { answers[q.id] = q.correctAnswer; });
  paper.sections.multipleChoice.forEach((q) => { answers[q.id] = q.correctAnswer; });
  paper.sections.matching.forEach((q) => { answers[q.id] = q.correctChoiceId; });
  paper.sections.written.forEach((q) => { answers[q.id] = q.correctAnswer; });

  const graded = gradeCombinedTest(paper, answers);
  assert.equal(graded.total, 8);
  assert.equal(graded.correctCount, 8);
  assert.equal(graded.scorePercent, 100);
});
