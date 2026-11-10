/**
 * Navigation Affordance & Breakpoint Policy Service
 * Single source of truth for header navigation modes, drawer lifecycle, and sidebar toggling.
 */

export const MOBILE_DRAWER_BREAKPOINT = 768;
export const SIDEBAR_BREAKPOINT = 960;

/**
 * Returns header navigation mode:
 * - 'drawer': mobile / split-screen drawer menu (width <= 768)
 * - 'sidebar': desktop collapsible folder sidebar (width > 960 in library and not admin dashboard)
 * - 'none': no left sidebar toggle (width 769-960 or outside library)
 */
export function getHeaderNavMode({ width, showLibrary = false, isAdminDashboard = false } = {}) {
  const w = Number(width);
  if (!Number.isFinite(w) || w <= 0) {
    return 'none';
  }

  // Mobile / Split-screen breakpoint: universal drawer across all application views
  if (w <= MOBILE_DRAWER_BREAKPOINT) {
    return 'drawer';
  }

  // Tablet & Dead-Zone breakpoint (769px - 960px): no desktop sidebar toggle
  if (w <= SIDEBAR_BREAKPOINT) {
    return 'none';
  }

  // Desktop full viewport (> 960px): sidebar toggle only available in Library non-admin view
  if (showLibrary && !isAdminDashboard) {
    return 'sidebar';
  }

  return 'none';
}

/**
 * Checks whether sidebar toggle is permitted in the current application mode.
 */
export function canToggleSidebar({ showLibrary = false, isAdminDashboard = false } = {}) {
  return Boolean(showLibrary && !isAdminDashboard);
}

/**
 * Determines if drawer should automatically close upon window resize.
 */
export function shouldAutoCloseDrawer({ width, isDrawerOpen = false } = {}) {
  const w = Number(width);
  if (!Number.isFinite(w) || !isDrawerOpen) {
    return false;
  }
  return w > MOBILE_DRAWER_BREAKPOINT;
}
