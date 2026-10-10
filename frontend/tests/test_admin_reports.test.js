import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('auth.js exports fetchAdminLearningReport and getExportReportCsvUrl', () => {
  const authSource = readFileSync(join(__dirname, '../src/services/auth.js'), 'utf8');
  assert.ok(authSource.includes('export async function fetchAdminLearningReport'), 'Must export fetchAdminLearningReport');
  assert.ok(authSource.includes('/api/admin/reports/learning'), 'Must call /api/admin/reports/learning');
  assert.ok(authSource.includes('export function getExportReportCsvUrl'), 'Must export getExportReportCsvUrl');
  assert.ok(authSource.includes('/api/admin/reports/export-csv'), 'Must point to /api/admin/reports/export-csv');
});

test('api.js exports syncStudyActivity', () => {
  const apiSource = readFileSync(join(__dirname, '../src/services/api.js'), 'utf8');
  assert.ok(apiSource.includes('export async function syncStudyActivity'), 'Must export syncStudyActivity');
  assert.ok(apiSource.includes('/api/sync/activity'), 'Must post to /api/sync/activity');
});

test('App.jsx passes onSwitchToStudentView to AdminWorkspace', () => {
  const appSource = readFileSync(join(__dirname, '../src/App.jsx'), 'utf8');
  assert.ok(appSource.includes('onSwitchToStudentView={() => handleToggleAdminViewMode(\'student\')}'), 'Must pass onSwitchToStudentView prop');
});

test('AdminWorkspace.jsx renders onSwitchToStudentView button, reports tab, filter bar, leaderboard podium, and data table', () => {
  const adminSource = readFileSync(join(__dirname, '../src/components/AdminWorkspace.jsx'), 'utf8');
  
  // Header button
  assert.ok(adminSource.includes('btn-switch-to-student'), 'Must render btn-switch-to-student');
  assert.ok(adminSource.includes('Xem góc nhìn học viên'), 'Must have student view button label');

  // Tab 5 button
  assert.ok(adminSource.includes('setActiveTab(\'reports\')'), 'Must have reports tab button');
  assert.ok(adminSource.includes('Báo Cáo & Thống Kê'), 'Must have Báo Cáo & Thống Kê label');

  // Reports tab content
  assert.ok(adminSource.includes('admin-reports-tab'), 'Must render admin-reports-tab container');
  assert.ok(adminSource.includes('report-filters-bar'), 'Must render report-filters-bar');
  assert.ok(adminSource.includes('report-summary-grid'), 'Must render 4 executive summary cards');
  assert.ok(adminSource.includes('admin-leaderboard-grid'), 'Must render leaderboard podium grid');
  assert.ok(adminSource.includes('leaderboard-podium-card'), 'Must render podium cards');
  assert.ok(adminSource.includes('admin-table-container'), 'Must render table container');
  assert.ok(adminSource.includes('admin-profile-modal-overlay'), 'Must support student profile modal');

  // Password form responsive fix
  assert.ok(adminSource.includes('minmax(180px, 1fr)'), 'Password form must use minmax(180px, 1fr)');
});

test('index.css includes responsive styling for reports tab and table scrolling', () => {
  const cssSource = readFileSync(join(__dirname, '../src/index.css'), 'utf8');
  assert.ok(cssSource.includes('.admin-reports-tab'), 'Must define .admin-reports-tab');
  assert.ok(cssSource.includes('.report-filters-bar'), 'Must define .report-filters-bar');
  assert.ok(cssSource.includes('.report-summary-grid'), 'Must define .report-summary-grid');
  assert.ok(cssSource.includes('.admin-leaderboard-grid'), 'Must define .admin-leaderboard-grid');
  assert.ok(cssSource.includes('-webkit-overflow-scrolling: touch;'), 'Table container must have smooth touch scrolling');
  assert.ok(cssSource.includes('min-width: 720px;'), 'Custom table must enforce min-width: 720px');
});
