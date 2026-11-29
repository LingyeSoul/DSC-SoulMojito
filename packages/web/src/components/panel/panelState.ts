import { create } from 'zustand'

/** Whether the side panel (character sheet, chat notes, prompt viewer) is shown on desktop. */
export const useSidePanel = create<{ open: boolean }>(() => ({ open: false }))

export const openSidePanel = (): void => useSidePanel.setState({ open: true })

export const closeSidePanel = (): void => useSidePanel.setState({ open: false })

export const toggleSidePanel = (): void =>
  useSidePanel.setState((state) => ({ open: !state.open }))
