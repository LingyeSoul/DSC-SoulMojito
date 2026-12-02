import { create } from 'zustand'

export type PanelTab =
  | 'character'
  | 'status'
  | 'notes'
  | 'bindings'
  | 'dataBank'
  | 'prompts'
  | 'session'
  | 'context'

/** Whether the side panel (character sheet, chat notes, prompt viewer) is shown on desktop. */
export const useSidePanel = create<{ open: boolean }>(() => ({ open: false }))

export const openSidePanel = (): void => useSidePanel.setState({ open: true })

export const closeSidePanel = (): void => useSidePanel.setState({ open: false })

export const toggleSidePanel = (): void =>
  useSidePanel.setState((state) => ({ open: !state.open }))

/** Width of the desktop side panel; persisted per browser. */
export const PANEL_WIDTH_KEY = 'soulmojito:panel-width'
export const PANEL_WIDTH_MIN = 300
export const PANEL_WIDTH_MAX = 720
export const PANEL_WIDTH_DEFAULT = 360

export const clampPanelWidth = (width: number): number => {
  const viewportMax = typeof window === 'undefined' ? PANEL_WIDTH_MAX : Math.floor(window.innerWidth * 0.7)
  return Math.min(Math.max(PANEL_WIDTH_MIN, Math.round(width)), Math.min(PANEL_WIDTH_MAX, viewportMax))
}

export const readPanelWidth = (): number => {
  try {
    const raw = localStorage.getItem(PANEL_WIDTH_KEY)
    if (raw === null) {
      return PANEL_WIDTH_DEFAULT
    }
    const stored = Number(raw)
    return Number.isFinite(stored) ? clampPanelWidth(stored) : PANEL_WIDTH_DEFAULT
  } catch {
    return PANEL_WIDTH_DEFAULT
  }
}

export const writePanelWidth = (width: number): void => {
  try {
    localStorage.setItem(PANEL_WIDTH_KEY, String(width))
  } catch {
    // Not writable: the width still lives for this panel while it is open.
  }
}
