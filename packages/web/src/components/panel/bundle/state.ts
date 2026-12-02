/** Open state and active section of the management panel. */
import { create } from 'zustand'

/** Every section the full panel renders; the tuple is the runtime source of truth. */
export const FULL_PANEL_SECTIONS = [
  'overview',
  'characters',
  'chats',
  'groups',
  'worlds',
  'presets',
  'personas',
  'quickReplies',
  'regex',
  'dataBank',
  'scripts',
  'scriptPlay',
  'workbench',
  'novels',
  'context',
  'notes',
  'session',
  'prompts',
  'bindings',
  'settingsGeneral',
  'settingsModels',
  'settingsDefaults',
  'settingsStorage',
  'settingsPanel',
  'backup',
  'settingsAbout',
] as const

export type FullPanelSection = (typeof FULL_PANEL_SECTIONS)[number]

export const isFullPanelSection = (value: unknown): value is FullPanelSection =>
  typeof value === 'string' && (FULL_PANEL_SECTIONS as readonly string[]).includes(value)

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
