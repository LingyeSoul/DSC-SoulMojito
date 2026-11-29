import { useState } from 'react'

export interface EditorCopy<T> {
  /** What the editor shows: its own copy once anything was edited or saved, else what was loaded; null before anything was loaded. */
  readonly shown: T | null
  /** True while the copy differs from what was last loaded or saved. */
  readonly dirty: boolean
  readonly edit: (next: T) => void
  /** Records the copy as what is stored now; called once its save has succeeded. */
  readonly markSaved: () => void
}

interface Copy<T> {
  readonly value: T
  /** True from a successful save until the next edit. */
  readonly saved: boolean
  /** What was loaded when the copy was last edited or saved. */
  readonly base: T | null
}

/**
 * An editor's copy of something stored. The copy gives way to what was loaded only while it
 * is clean and a newer load has arrived: the re-read that follows a save does not flash the
 * pre-save content back, and no re-read replaces unsaved edits.
 */
export const useEditorCopy = <T>(loaded: T | null): EditorCopy<T> => {
  const [copy, setCopy] = useState<Copy<T> | null>(null)
  // Saved and untouched since, with a newer load in: the stored value is the editor's copy again.
  const live = copy === null || (copy.saved && copy.base !== loaded) ? null : copy
  return {
    shown: live === null ? loaded : live.value,
    dirty: live !== null && !live.saved,
    edit: (next) => setCopy({ value: next, saved: false, base: loaded }),
    markSaved: () =>
      setCopy((current) => (current === null ? current : { value: current.value, saved: true, base: loaded })),
  }
}
