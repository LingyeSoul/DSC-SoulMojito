import { create } from 'zustand'

/** Sections of the settings dialog, in navigation order. */
export type SettingsSection = 'general' | 'models' | 'defaults' | 'storage' | 'panel' | 'about'

/** Whether the settings dialog is open and which section it shows. */
export const useSettingsDialog = create<{ open: boolean; section: SettingsSection }>(() => ({
  open: false,
  section: 'general',
}))

export const openSettings = (section: SettingsSection): void =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = (): void => useSettingsDialog.setState({ open: false })
