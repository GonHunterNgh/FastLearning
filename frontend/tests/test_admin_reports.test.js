import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readCssWithImports, readModuleGraph, readOwnedSource } from './helpers/readSource.js';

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
  const adminSource = readOwnedSource('src/components/AdminWorkspace.jsx');
  const adminGraph = readModuleGraph('src/components/AdminWorkspace.jsx');
  const reportsSource = readOwnedSource('src/components/admin/AdminReportsTab.jsx');
  const usersSource = readOwnedSource('src/components/admin/AdminUsersTab.jsx');
  const profileModalSource = readOwnedSource('src/components/admin/StudentProfileModal.jsx');

  // Verify extracted children are actually wired into AdminWorkspace via Babel AST graph and JSX props
  assert.ok(adminGraph.orderedPaths.some((p) => p.endsWith('/AdminReportsTab.jsx')), 'AdminWorkspace must import AdminReportsTab');
  assert.ok(adminGraph.orderedPaths.some((p) => p.endsWith('/AdminUsersTab.jsx')), 'AdminWorkspace must import AdminUsersTab');
  assert.ok(adminGraph.orderedPaths.some((p) => p.endsWith('/StudentProfileModal.jsx')), 'AdminWorkspace must import StudentProfileModal');
  assert.ok(adminSource.includes('<AdminReportSection'), 'AdminWorkspace must render AdminReportSection');
  assert.ok(adminSource.includes('reportData={reportData}'), 'AdminWorkspace must pass reportData prop to AdminReportSection');
  assert.ok(adminGraph.combined.includes('<AdminReportsTab'), 'AdminWorkspace graph must render AdminReportsTab');
  assert.ok(adminGraph.combined.includes('setSelectedStudentProfile={setSelectedStudentProfile}'), 'AdminWorkspace graph must wire student profile callback');
  assert.ok(adminSource.includes('<AdminUsersTab'), 'AdminWorkspace must render AdminUsersTab');
  assert.ok(adminGraph.combined.includes('<StudentProfileModal'), 'AdminWorkspace graph must render StudentProfileModal');
  assert.ok(adminGraph.combined.includes('<StudentReminderModal'), 'AdminWorkspace graph must render StudentReminderModal');
  assert.ok(adminGraph.combined.includes('<BroadcastModal'), 'AdminWorkspace graph must render BroadcastModal');

  // Header button (owned by shell)
  assert.ok(adminSource.includes('btn-switch-to-student'), 'Must render btn-switch-to-student');
  assert.ok(adminSource.includes('Xem góc nhìn học viên'), 'Must have student view button label');

  // Tab 5 button (owned by shell)
  assert.ok(adminSource.includes('setActiveTab(\'reports\')'), 'Must have reports tab button');
  assert.ok(adminSource.includes('Báo Cáo & Thống Kê'), 'Must have Báo Cáo & Thống Kê label');

  // Reports tab content (owned by AdminReportsTab + StudentProfileModal)
  assert.ok(reportsSource.includes('admin-reports-tab'), 'Must render admin-reports-tab container');
  assert.ok(reportsSource.includes('report-filters-bar'), 'Must render report-filters-bar');
  assert.ok(reportsSource.includes('report-summary-grid'), 'Must render 4 executive summary cards');
  assert.ok(reportsSource.includes('admin-leaderboard-grid'), 'Must render leaderboard podium grid');
  assert.ok(reportsSource.includes('leaderboard-podium-card'), 'Must render podium cards');
  assert.ok(reportsSource.includes('admin-table-container'), 'Must render table container');
  assert.ok(profileModalSource.includes('admin-profile-modal-overlay'), 'Must support student profile modal');

  // Password form responsive fix (owned by AdminUsersTab)
  assert.ok(usersSource.includes('minmax(180px, 1fr)'), 'Password form must use minmax(180px, 1fr)');
});

test('admin.css (lazy-loaded by AdminWorkspace/AdminModal) includes responsive styling for reports tab and table scrolling', () => {
  const adminCssSource = readOwnedSource('src/components/admin/admin.css');
  const globalCssSource = readCssWithImports('src/index.css');
  assert.ok(adminCssSource.includes('.admin-reports-tab'), 'Must define .admin-reports-tab');
  assert.ok(adminCssSource.includes('.report-filters-bar'), 'Must define .report-filters-bar');
  assert.ok(adminCssSource.includes('.report-summary-grid'), 'Must define .report-summary-grid');
  assert.ok(adminCssSource.includes('.admin-leaderboard-grid'), 'Must define .admin-leaderboard-grid');
  assert.ok(adminCssSource.includes('-webkit-overflow-scrolling: touch;'), 'Table container must have smooth touch scrolling');
  assert.ok(adminCssSource.includes('min-width: 720px;'), 'Custom table must enforce min-width: 720px');
  assert.equal(globalCssSource.includes('.admin-reports-tab'), false, 'Global index.css must not eagerly bundle lazy admin.css');
});
