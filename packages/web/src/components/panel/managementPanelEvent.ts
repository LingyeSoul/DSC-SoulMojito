/** Page event that opens the management panel from any shell surface. */
export const MANAGEMENT_PANEL_EVENT = 'soulmojito:open-management-panel'

/**
 * A click may arrive while the panel bundle is still in its lazy chunk. Keep
 * the request until the bundle applies, so the first click is never dropped.
 */
let pending = false

export const requestManagementPanel = (): void => {
  pending = true
  window.dispatchEvent(new Event(MANAGEMENT_PANEL_EVENT))
}

export const consumeManagementPanelRequest = (): boolean => {
  const requested = pending
  pending = false
  return requested
}
