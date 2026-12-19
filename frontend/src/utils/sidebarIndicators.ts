// Refresh only after a confirmed write, or when the window becomes active.
export const sidebarIndicatorsChanged = 'qz:sidebar-indicators-changed'
export function refreshSidebarIndicators() {
  window.dispatchEvent(new Event(sidebarIndicatorsChanged))
}
