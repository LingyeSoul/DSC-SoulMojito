import type { FullPanelSection } from './bundle/state.js'

/** Page event that opens the management panel from any shell surface. */
export const MANAGEMENT_PANEL_EVENT = 'soulmojito:open-management-panel'

let pending: FullPanelSection | null = null

/**
 * A click may arrive while the panel bundle is still in its lazy chunk. Keep
 * the requested section until the bundle applies, so the first click is never dropped.
 */
export const requestManagementPanel = (section: FullPanelSection = 'overview'): void => {
  pending = section
  window.dispatchEvent(new CustomEvent(MANAGEMENT_PANEL_EVENT, { detail: { section } }))
}

export const consumeManagementPanelRequest = (): FullPanelSection | null => {
  const requested = pending
  pending = null
  return requested
}
