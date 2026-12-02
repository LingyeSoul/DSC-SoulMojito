import { useRef, useState } from 'react'
import type { ScriptDetailView, ScriptSummaryView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { readFileBytes } from '../../utils/files.js'
import { useChatStore } from '../../services/chat/store.js'
import { showToast } from '../base/toastState.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { IconImport16 } from '../base/icons-extra.js'
import styles from './ScriptsSection.module.css'

interface ScriptListItem {
  readonly script: ScriptSummaryView
  readonly boundCharacters: readonly string[]
}

const scriptFormatOf = (file: File): 'txt' | 'md' | 'epub' =>
  /\.epub$/i.test(file.name) ? 'epub' : /\.md$/i.test(file.name) ? 'md' : 'txt'

const nameOf = (file: File): string => file.name.replace(/\.[^.]+$/, '').trim() || file.name

/** The script library: import, chunk count, bindings and a read-only segment viewer. */
export const ScriptsSection = () => {
  const t = useTranslate()
  const characters = useChatStore((state) => state.characters)
  const data = useAsyncValue(() => tavernRpc.call('scriptPlay.list', null), 'scriptPlay.list')
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<ScriptDetailView | null>(null)
  const [reading, setReading] = useState(false)

  const bindings = data.value?.bindings ?? {}
  const items: readonly ScriptListItem[] = (data.value?.scripts ?? []).map((script) => ({
    script,
    boundCharacters: Object.entries(bindings)
      .filter(([, name]) => name === script.name)
      .map(([character]) => character),
  }))

  const importFile = async (file: File): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const format = scriptFormatOf(file)
      const bytes = await readFileBytes(file)
      await tavernRpc.call('scriptPlay.import', {
        name: nameOf(file),
        text: format === 'epub' ? null : new TextDecoder().decode(bytes),
        bytes: format === 'epub' ? bytes : null,
        format,
      })
      showToast({ key: 'scriptPlayImported', params: { name: nameOf(file) } })
      data.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const bind = async (character: string, scriptName: string | null): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await tavernRpc.call('scriptPlay.bind', { character, scriptName })
      data.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const read = async (name: string): Promise<void> => {
    setReading(true)
    setError(null)
    try {
      setDetail(await tavernRpc.call('scriptPlay.read', { name }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setReading(false)
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <p className={styles.hint}>{t('scriptPlayHint')}</p>
        <Button
          size="s"
          disabled={busy}
          data-testid="script-play-import"
          onClick={() => fileRef.current?.click()}
        >
          <IconImport16 /> {t('scriptPlayImport')}
        </Button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept=".txt,.md,.epub,text/plain,text/markdown,application/epub+zip"
          data-testid="script-play-import-input"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file !== undefined) {
              void importFile(file)
            }
          }}
        />
      </div>
      {error === null ? null : (
        <p className={styles.error} data-testid="script-play-error">
          {t('scriptPlayFailed', { message: error })}
        </p>
      )}
      {items.length === 0 ? (
        <p className={styles.empty}>{t('scriptPlayEmpty')}</p>
      ) : (
        <ul className={styles.list} data-testid="script-play-list">
          {items.map(({ script, boundCharacters }) => (
            <li key={script.name} className={styles.row}>
              <div className={styles.head}>
                <span className={styles.name}>{script.name}</span>
                <span className={styles.meta}>
                  {script.format.toUpperCase()} · {t('scriptPlayChunks', { count: script.chunkCount })}
                </span>
                <span className={styles.spacer} />
                <Button
                  size="s"
                  variant="outlined"
                  disabled={reading}
                  data-testid={`script-play-read-${script.name}`}
                  onClick={() => void read(script.name)}
                >
                  {t('scriptPlayRead')}
                </Button>
              </div>
              <div className={styles.bindings}>
                {boundCharacters.length === 0 ? (
                  <span className={styles.muted}>{t('scriptPlayUnbound')}</span>
                ) : (
                  boundCharacters.map((character) => (
                    <span key={character} className={styles.tag}>
                      {t('scriptPlayBoundTo', { name: character })}
                      <button
                        type="button"
                        className={styles.unbind}
                        aria-label={t('scriptPlayUnbind')}
                        disabled={busy}
                        onClick={() => void bind(character, null)}
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
                <select
                  className={styles.select}
                  aria-label={t('scriptPlayBind')}
                  value=""
                  disabled={busy || characters.length === 0}
                  onChange={(event) => {
                    const character = event.currentTarget.value
                    if (character !== '') {
                      void bind(character, script.name)
                    }
                  }}
                >
                  <option value="">{t('scriptPlayBind')}</option>
                  {characters.map((character) => (
                    <option key={character.name} value={character.name}>
                      {character.nickname}
                    </option>
                  ))}
                </select>
              </div>
            </li>
          ))}
        </ul>
      )}
      {detail === null ? null : (
        <Modal
          title={detail.name}
          closable
          className={styles.detailDialog}
          onClose={() => setDetail(null)}
        >
          <p className={styles.meta}>
            {detail.format.toUpperCase()} · {t('scriptPlayChunks', { count: detail.chunkCount })}
          </p>
          <div className={styles.chunks}>
            {detail.chunks.map((chunk) => (
              <details key={chunk.index} className={styles.chunk}>
                <summary>{t('scriptPlayChunkLabel', { index: chunk.index + 1 })}</summary>
                <pre>{chunk.text}</pre>
              </details>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}