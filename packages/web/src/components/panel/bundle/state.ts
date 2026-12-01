/** Open state and active section of the management panel. */
import { create } from 'zustand'

/** Every section the full panel renders. */
export type FullPanelSection =
  | 'overview'
  | 'characters'
  | 'chats'
  | 'groups'
  | 'worlds'
  | 'presets'
  | 'personas'
  | 'quickReplies'
  | 'regex'
  | 'dataBank'
  | 'scripts'
  | 'context'
  | 'notes'
  | 'session'
  | 'prompts'
  | 'bindings'
  | 'settingsGeneral'
  | 'settingsModels'
  | 'settingsDefaults'
  | 'settingsStorage'
  | 'backup'
  | 'settingsAbout'

interface FullPanelState {
  readonly open: boolean
  readonly section: FullPanelSection
}

export const useFullPanel = create<FullPanelState>(() => ({ open: false, section: 'overview' }))

export const openFullPanel = (section: FullPanelSection = 'overview'): void =>
  useFullPanel.setState({ open: true, section })

export const closeFullPanel = (): void => useFullPanel.setState({ open: false })

export const setFullPanelSection = (section: FullPanelSection): void =>
  useFullPanel.setState({ section })
