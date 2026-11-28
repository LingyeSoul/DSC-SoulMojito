import { useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { importCharacterCard } from '../../services/chat/store.js'
import styles from './CharacterImport.module.css'

/** Hidden file input styled as a button that imports a Tavern JSON/PNG card. */
export const CharacterImport = () => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const onFile = async (file: File): Promise<void> => {
    setBusy(true)
    try {
      await importCharacterCard(file)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className={styles.import}
        data-testid="import-character-button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? t('tavernImportCharacterBusy') : t('tavernImportCharacter')}
      </button>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept=".json,.png,application/json,image/png"
        data-testid="import-character"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void onFile(file)
          }
        }}
      />
    </>
  )
}