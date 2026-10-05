import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const viteConfig = fs.readFileSync(path.join(__dirname, '../vite.config.js'), 'utf8');
const mainPy = fs.readFileSync(path.join(__dirname, '../../backend/main.py'), 'utf8');

test("vite.config.js dùng base './' tương đối để phục vụ từ /home", () => {
  assert.match(viteConfig, /base\s*:\s*['"]\.\/['"]/);
});

test('main.py có route GET / trả file landing', () => {
  assert.ok(mainPy.includes('landing-quizfast-public.html'), 'thiếu file landing trong main.py');
  assert.ok(
    mainPy.includes('@app.get("/")') || mainPy.includes("@app.get('/')"),
    'thiếu route GET / trong main.py',
  );
});

test('main.py mount dist tại /home + fallback SPA về index.html (+ redirect /app cũ)', () => {
  assert.ok(
    mainPy.includes('app.mount("/home"') || mainPy.includes("app.mount('/home'"),
    'thiếu mount /home trong main.py',
  );
  assert.ok(mainPy.includes('/home/{full_path:path}'), 'thiếu fallback route /home/* trong main.py');
  assert.ok(mainPy.includes('index.html'), 'fallback phải trả dist/index.html');
  assert.ok(mainPy.includes('/home/{full_path:path}') || mainPy.includes('"/home"'), 'thiếu route /home không slash');
  assert.ok(mainPy.includes('/app/{full_path:path}'), 'thiếu redirect tương thích /app cũ');
});

test('main.py chặn URL file .html thô, redirect về /', () => {
  assert.ok(mainPy.includes('/landing-quizfast-public.html'), 'thiếu route chặn file landing .html');
  assert.ok(mainPy.includes('RedirectResponse'), 'route chặn phải redirect');
});
