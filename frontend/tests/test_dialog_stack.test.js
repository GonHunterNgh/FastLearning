import { test } from 'node:test';
import assert from 'node:assert/strict';

// Test module exports and contracts for Modal Manager & Dialog Stack (Phase 1)
test('modalRegistry defines MODAL_IDS and components for all standard modals', async () => {
  const { MODAL_IDS, MODAL_COMPONENTS, STARTUP_MODAL_PRIORITIES } = await import('../src/components/modals/modalRegistry.js');

  assert.ok(MODAL_IDS.CREATE_SET, 'MODAL_IDS.CREATE_SET must exist');
  assert.ok(MODAL_IDS.CREATE_VOCAB, 'MODAL_IDS.CREATE_VOCAB must exist');
  assert.ok(MODAL_IDS.IMPORT, 'MODAL_IDS.IMPORT must exist');
  assert.ok(MODAL_IDS.SETTINGS, 'MODAL_IDS.SETTINGS must exist');
  assert.ok(MODAL_IDS.DAILY_DUE_GREETING, 'MODAL_IDS.DAILY_DUE_GREETING must exist');
  assert.ok(MODAL_IDS.HELP, 'MODAL_IDS.HELP must exist');
  assert.ok(MODAL_IDS.VOICE_ONBOARDING, 'MODAL_IDS.VOICE_ONBOARDING must exist');
  assert.ok(MODAL_IDS.REMINDER_ONBOARDING, 'MODAL_IDS.REMINDER_ONBOARDING must exist');
  assert.ok(MODAL_IDS.ADMIN, 'MODAL_IDS.ADMIN must exist');
  assert.ok(MODAL_IDS.FEEDBACK, 'MODAL_IDS.FEEDBACK must exist');
  assert.ok(MODAL_IDS.HANDS_FREE, 'MODAL_IDS.HANDS_FREE must exist');
  assert.ok(MODAL_IDS.ANALYTICS, 'MODAL_IDS.ANALYTICS must exist');
  assert.equal(MODAL_IDS.INSTALL_APP, undefined, 'INSTALL_APP removed from modalRegistry to prevent duplicate render (B65)');

  assert.ok(MODAL_COMPONENTS[MODAL_IDS.CREATE_SET], 'CreateSetModal component registered');
  assert.ok(MODAL_COMPONENTS[MODAL_IDS.SETTINGS], 'SettingsModal component registered');
  assert.ok(MODAL_COMPONENTS[MODAL_IDS.HELP], 'HelpModal component registered');

  assert.ok(STARTUP_MODAL_PRIORITIES[MODAL_IDS.DAILY_DUE_GREETING], 'DailyDueGreeting priority registered');
});

test('useModal helper manages stack, nesting, priority and Sentinel interfaces', async () => {
  const { createModalStack } = await import('../src/components/modals/useModal.js');

  const stack = createModalStack();

  assert.equal(stack.hasOpenModal(), false);
  assert.equal(stack.canConsumeBack(), false);
  assert.equal(stack.closeTop(), false);

  // Mở modal A
  stack.open('settings', { theme: 'dark' });
  assert.equal(stack.hasOpenModal(), true);
  assert.equal(stack.canConsumeBack(), true);
  assert.equal(stack.getActiveModals().length, 1);
  assert.equal(stack.getActiveModals()[0].id, 'settings');
  assert.equal(stack.getActiveModals()[0].props.theme, 'dark');

  // Mở modal B lồng trên modal A
  stack.open('feedback', { source: 'settings' });
  assert.equal(stack.getActiveModals().length, 2);
  assert.equal(stack.getActiveModals()[1].id, 'feedback');

  // Mở lại modal đã có -> đẩy lên đỉnh
  stack.open('settings', { theme: 'light' });
  assert.equal(stack.getActiveModals().length, 2);
  assert.equal(stack.getActiveModals()[1].id, 'settings');
  assert.equal(stack.getActiveModals()[1].props.theme, 'light');

  // closeTop đóng modal trên cùng
  const closedTop = stack.closeTop();
  assert.equal(closedTop, true);
  assert.equal(stack.getActiveModals().length, 1);
  assert.equal(stack.getActiveModals()[0].id, 'feedback');

  // close đóng theo ID cụ thể
  stack.close('feedback');
  assert.equal(stack.hasOpenModal(), false);
  assert.equal(stack.canConsumeBack(), false);
});

test('useModal startup modal priority queue resolves in priority order', async () => {
  const { createModalStack } = await import('../src/components/modals/useModal.js');

  const stack = createModalStack();

  // Đẩy 3 modal startup với độ ưu tiên khác nhau
  stack.enqueueStartup('install_app', { priority: 40 });
  stack.enqueueStartup('voice_onboarding', { priority: 10 });
  stack.enqueueStartup('daily_due_greeting', { priority: 30 });

  const next1 = stack.popNextStartup();
  assert.equal(next1.id, 'install_app', 'Priority 40 phải xuất hiện đầu tiên');

  const next2 = stack.popNextStartup();
  assert.equal(next2.id, 'daily_due_greeting', 'Priority 30 xuất hiện tiếp theo');

  const next3 = stack.popNextStartup();
  assert.equal(next3.id, 'voice_onboarding', 'Priority 10 xuất hiện cuối cùng');

  assert.equal(stack.popNextStartup(), null, 'Hàng đợi rỗng trả về null');
});

test('DialogStack wraps lazy HelpModal inside Suspense to prevent React error #426 on synchronous open', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dialogStackPath = path.resolve(import.meta.dirname, '../src/components/modals/DialogStack.jsx');
  const source = fs.readFileSync(dialogStackPath, 'utf8');

  // HelpModal is registered via React.lazy in modalRegistry.js; rendering it without Suspense
  // throws Minified React error #426 when opened from a synchronous click handler.
  const helpCaseMatch = source.match(/case\s+MODAL_IDS\.HELP\s*:[\s\S]*?(?=case\s+MODAL_IDS\.|default\s*:)/);
  assert.ok(helpCaseMatch, 'DialogStack must handle MODAL_IDS.HELP');
  assert.match(
    helpCaseMatch[0],
    /<Suspense\b[\s\S]*?<HelpModal\b[\s\S]*?<\/Suspense>/,
    'MODAL_IDS.HELP branch in DialogStack must wrap <HelpModal /> in <Suspense>'
  );
});
