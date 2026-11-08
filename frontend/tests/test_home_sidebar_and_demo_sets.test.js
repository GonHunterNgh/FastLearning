import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('Fix 1: App.jsx injects availableDemoSets into logged-in user and creates Thư mục Mẫu', () => {
  const appPath = path.join(__dirname, '../src/App.jsx');
  const appContent = fs.readFileSync(appPath, 'utf8');

  // Verify availableDemoSets injection
  assert.ok(
    appContent.includes('availableDemoSets') && appContent.includes('DEFAULT_GUEST_SETS.filter'),
    'App.jsx must inject availableDemoSets from DEFAULT_GUEST_SETS'
  );

  // Verify folder-demo is created/preserved for logged in users
  assert.ok(
    appContent.includes("id: 'folder-demo'") && appContent.includes("name: 'Thư mục Mẫu'"),
    'App.jsx must ensure Thư mục Mẫu (folder-demo) exists for demo sets'
  );
});

test('Fix 1 (Cloud Guard): auth.js strips demo sets and folder-demo before sending to backend', () => {
  const authPath = path.join(__dirname, '../src/services/auth.js');
  const authContent = fs.readFileSync(authPath, 'utf8');

  assert.ok(
    authContent.includes('systemDemoSetIds') && authContent.includes("f.id !== 'folder-demo'"),
    'auth.js must filter out systemDemoSetIds and folder-demo from cloud sync'
  );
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
  const cssPath = path.join(__dirname, '../src/index.css');
  const cssContent = fs.readFileSync(cssPath, 'utf8');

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
