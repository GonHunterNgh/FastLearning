import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('default catalog contains the three user-owned sample templates', async () => {
  const { DEFAULT_GUEST_SETS } = await import('../src/services/defaultSetsData.js');
  assert.deepEqual(DEFAULT_GUEST_SETS.map(s => s.id).sort(), ['set-guest-fun-daily', 'set-guest-trial', 'set-kokoro-trial']);
  assert.equal(DEFAULT_GUEST_SETS.reduce((n,s) => n + s.cards.length,0),27);
});

test('Fix 2: App.jsx initializes isSidebarCollapsed to false (always open by default on Home)', () => {
  const appPath = path.join(__dirname, '../src/App.jsx');
  const appContent = fs.readFileSync(appPath, 'utf8');

  assert.ok(
    appContent.includes('const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);'),
    'isSidebarCollapsed must default to false (open by default)'
  );
});

test('Fix 3: index.css centers and bounds layout to 1040px when sidebar is collapsed', () => {
  const cssContent = readCssWithImports('src/index.css');

  assert.ok(
    cssContent.includes('.quizlet-dashboard-layout.sidebar-collapsed') &&
    cssContent.includes('max-width: 1040px'),
    '.quizlet-dashboard-layout.sidebar-collapsed must have max-width: 1040px'
  );

  assert.ok(
    cssContent.includes('.quizlet-dashboard-main') &&
    cssContent.includes('max-width: 1040px') &&
    cssContent.includes('margin: 0 auto'),
    '.quizlet-dashboard-main must have max-width: 1040px and margin: 0 auto'
  );
});
