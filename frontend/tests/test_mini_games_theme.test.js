import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readCssWithImports } from './helpers/readSource.js';

const srcPath = (rel) => {
  const clean = rel.replace(/^frontend\//, '');
  const fromRoot = path.resolve('frontend', clean);
  return fs.existsSync(fromRoot) ? fromRoot : path.resolve(clean);
};

test('Mini games (Match, Spelling, Quiz) do not have invisible white text in light mode and support correct status colors', () => {
  const css = readCssWithImports('src/index.css');

  // Kiểm tra rule light theme cho MatchMode tiles
  assert.match(css, /\[data-theme=["']light["']\]\s*\.match-tile-word\s*\{[^}]*color:\s*var\(--text-primary\)/, 'Match tile word must be visible text in light mode');
  assert.match(css, /\[data-theme=["']light["']\]\s*\.match-tile-def\s*\{[^}]*color:\s*var\(--text-secondary\)/, 'Match tile def must be muted text in light mode');

  // Kiểm tra rule light theme cho SpellingMode
  assert.match(css, /\[data-theme=["']light["']\]\s*\.spelling-def-text\s*\{[^}]*color:\s*var\(--text-primary\)/, 'Spelling definition text must be dark text in light mode');

  // Kiểm tra rule light theme cho QuizMode
  assert.match(css, /\[data-theme=["']light["']\]\s*\.quiz-question-box/, 'Quiz question box must have light theme style');

  // Progress gradient xanh cũ phải bị thay bằng biến theme
  for (const f of ['src/components/QuizMode.jsx', 'src/components/SpellingMode.jsx']) {
    const src = fs.readFileSync(srcPath(f), 'utf8');
    assert.doesNotMatch(src, /linear-gradient\(90deg,\s*#(?:4255ff|23c289)/, `${f} must not use old blue/green progress gradient`);
  }
});
