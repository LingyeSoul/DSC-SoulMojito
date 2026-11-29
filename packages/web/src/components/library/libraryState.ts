import { create } from 'zustand'

/** Sections of the library, in navigation order. */
export type LibrarySection = 'characters' | 'worlds' | 'presets' | 'regex' | 'personas' | 'quickReplies' | 'backup'

/** Whether the library is open and which section it shows. */
export const useLibraryDialog = create<{ open: boolean; section: LibrarySection }>(() => ({
  open: false,
  section: 'characters',
}))

export const openLibrary = (section: LibrarySection): void =>
  useLibraryDialog.setState({ open: true, section })

export const closeLibrary = (): void => useLibraryDialog.setState({ open: false })
