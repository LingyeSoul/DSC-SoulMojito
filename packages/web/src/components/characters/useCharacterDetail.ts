import { useEffect } from 'react'
import type { CharacterView } from '@dsc/contracts'
import { loadCharacterDetail, reportLoadError, useChatStore } from '../../services/chat/store.js'

/** The full card of one character, loading it on first use; null until it arrives. */
export const useCharacterDetail = (name: string | null): CharacterView | null => {
  const detail = useChatStore((state) => (name === null ? undefined : state.characterDetails[name]))
  useEffect(() => {
    if (name === null || detail !== undefined) {
      return
    }
    void loadCharacterDetail(name).catch((error: unknown) => {
      reportLoadError(error)
    })
  }, [name, detail])
  return detail ?? null
}
