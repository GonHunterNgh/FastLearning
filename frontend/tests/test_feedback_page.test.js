import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readSrc(relativePath) {
  const candidates = [
    path.resolve(relativePath),
    path.resolve('frontend', relativePath),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  throw new Error(`File not found: ${relativePath}`);
}

test('FeedbackPage exists and wires community list + create form', () => {
  const page = readSrc('src/components/FeedbackPage.jsx');
  assert.match(page, /fetchCommunityFeedbacks/, 'FeedbackPage must load community feedbacks');
  assert.match(page, /submitFeedback/, 'FeedbackPage must allow creating new feedback');
  assert.match(page, /Lỗi &amp; Góp ý cộng đồng|Lỗi & Góp ý cộng đồng/, 'FeedbackPage must render dedicated page title');
  assert.match(page, /Tạo báo lỗi \/ Góp ý/, 'FeedbackPage must provide create button');
  assert.match(page, /Đang xử lý/, 'FeedbackPage must show open status filter/pill');
  assert.match(page, /Đã khắc phục/, 'FeedbackPage must show resolved status filter/pill');
});

test('CatalogWorkspace, WorkspaceSidebar, and App wire feedback as a dedicated subView', () => {
  const workspace = readSrc('src/components/catalog/CatalogWorkspace.jsx');
  const sidebar = readSrc('src/components/catalog/WorkspaceSidebar.jsx');
  const app = readSrc('src/App.jsx');
  const api = readSrc('src/services/api.js');

  assert.match(workspace, /import\('\.\.\/FeedbackPage'\)/, 'CatalogWorkspace must lazy-load FeedbackPage');
  assert.match(workspace, /q\.tab === ['"]feedback['"]/, 'resolveInitialSubView must support ?tab=feedback');
  assert.match(workspace, /subView === ['"]feedback['"]/, 'CatalogWorkspace must render FeedbackPage when subView is feedback');
  assert.match(workspace, /feedbackJumpSeq/, 'CatalogWorkspace must accept feedbackJumpSeq');

  assert.match(sidebar, /subView === ['"]feedback['"]/, 'WorkspaceSidebar must highlight active feedback tab');
  assert.match(sidebar, /onSwitchTab\?\.\(['"]feedback['"]\)/, 'WorkspaceSidebar must switch to feedback tab');

  assert.match(app, /handleOpenFeedbackPage/, 'App.jsx must define handleOpenFeedbackPage');
  assert.match(app, /feedbackJumpSeq=\{feedbackJumpSeq\}/, 'App.jsx must pass feedbackJumpSeq to CatalogWorkspace');
  assert.match(api, /export async function fetchCommunityFeedbacks/, 'api.js must export fetchCommunityFeedbacks');
});
