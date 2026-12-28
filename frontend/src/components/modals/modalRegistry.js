import React from 'react';

/**
 * Danh mục định danh chuẩn hoá cho tất cả các modal trong ứng dụng.
 */
export const MODAL_IDS = {
  CREATE_SET: 'create_set',
  CREATE_VOCAB: 'create_vocab',
  IMPORT: 'import',
  SETTINGS: 'settings',
  DAILY_DUE_GREETING: 'daily_due_greeting',
  HELP: 'help',
  VOICE_ONBOARDING: 'voice_onboarding',
  REMINDER_ONBOARDING: 'reminder_onboarding',
  ONBOARDING_GUIDE: 'onboarding_guide',
  ADMIN: 'admin',
  FEEDBACK: 'feedback',
  HANDS_FREE: 'hands_free',
  ANALYTICS: 'analytics',
  COMMAND_PALETTE: 'command_palette',
};

/**
 * Bản đồ ánh xạ từ modalId sang React Component tương ứng.
 * Bảo tồn chính xác chiến lược lazy-loading ban đầu để tối ưu hoá bundle size.
 */
export const MODAL_COMPONENTS = {
  [MODAL_IDS.CREATE_SET]: React.lazy(() => import('../CreateSetModal.jsx')),
  [MODAL_IDS.CREATE_VOCAB]: React.lazy(() => import('../CreateVocabModal.jsx')),
  [MODAL_IDS.IMPORT]: React.lazy(() => import('../ImportModal.jsx')),
  [MODAL_IDS.SETTINGS]: React.lazy(() => import('../SettingsModal.jsx')),
  [MODAL_IDS.DAILY_DUE_GREETING]: React.lazy(() => import('../DailyDueGreetingModal.jsx')),
  [MODAL_IDS.HELP]: React.lazy(() => import('../HelpModal.jsx')),
  [MODAL_IDS.VOICE_ONBOARDING]: React.lazy(() => import('../VoiceOnboardingModal.jsx')),
  [MODAL_IDS.REMINDER_ONBOARDING]: React.lazy(() => import('../ReminderOnboardingModal.jsx')),
  [MODAL_IDS.ONBOARDING_GUIDE]: React.lazy(() => import('../OnboardingGuideModal.jsx')),
  [MODAL_IDS.ADMIN]: React.lazy(() => import('../AdminModal.jsx')),
  [MODAL_IDS.FEEDBACK]: React.lazy(() => import('../FeedbackModal.jsx')),
  [MODAL_IDS.HANDS_FREE]: React.lazy(() => import('../HandsFreeAudioModal.jsx')),
  [MODAL_IDS.ANALYTICS]: React.lazy(() => import('../AnalyticsModal.jsx')),
  [MODAL_IDS.COMMAND_PALETTE]: React.lazy(() => import('../CommandPaletteModal.jsx')),
};

/**
 * Mức ưu tiên hiển thị cho các modal khởi động (Startup Modals).
 * Modal có mức ưu tiên cao hơn sẽ xuất hiện trước trong hàng đợi mở app.
 */
export const STARTUP_MODAL_PRIORITIES = {
  [MODAL_IDS.ONBOARDING_GUIDE]: 40,
  [MODAL_IDS.DAILY_DUE_GREETING]: 30,
  [MODAL_IDS.REMINDER_ONBOARDING]: 20,
  [MODAL_IDS.VOICE_ONBOARDING]: 10,
};
