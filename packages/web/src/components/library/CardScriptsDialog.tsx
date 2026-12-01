import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CharacterScriptView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { readCharacterScriptDocument, readCharacterScripts } from '../../services/library.js'
import { Button } from '../base/Button.js'
import { IconPlay16, IconStop16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Modal } from '../base/Modal.js'
import { installTavernHelperBridge, type FramePrefs, type TavernHelperBridge } from '../frontend/tavernHelperBridge.js'
import { readFrontendStorage } from '../frontend/frontendStorage.js'
import styles from './CardScriptsDialog.module.css'

interface CardScriptsDialogProps {
  readonly name: string
  readonly displayName: string
  readonly onClose: () => void
}

interface RunningScript {
  readonly id: string
  readonly name: string
  readonly html: string
  /** Scopes this run's helper messages; the document RPC and the bridge share it. */
  readonly token: string
}

/**
 * The card-supplied scripts of one character: what they are, and a sandboxed run of
 * one at a time. The document is built by the runtime; this dialog never edits the
 * script text and the frame never gets same-origin access to the app.
 */
export const CardScriptsDialog = ({ name, displayName, onClose }: CardScriptsDialogProps) => {
  const t = useTranslate()
  const scripts = useAsyncValue(() => readCharacterScripts(name), name)
  const [running, setRunning] = useState<RunningScript | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [framePrefs, setFramePrefs] = useState<FramePrefs | null>(null)
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const bridgeRef = useRef<TavernHelperBridge | null>(null)
  // Only the latest run may replace the frame; a stopped or superseded one never lands.
  const runSequence = useRef(0)

  // Layout effect, not effect: the helper listener must exist before the srcdoc's
  // own scripts start posting their first requests.
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (running === null || frame === null) {
      return
    }
    const bridge = installTavernHelperBridge({
      frame,
      token: running.token,
      character: name,
      scriptId: running.id,
      scriptName: running.name,
      mode: 'script',
      onFramePrefs: setFramePrefs,
    })
    bridgeRef.current = bridge
    return () => {
      bridge.dispose()
      if (bridgeRef.current === bridge) {
        bridgeRef.current = null
      }
    }
  }, [running, name])

  useEffect(
    () => () => {
      runSequence.current += 1
    },
    []
  )

  const stop = (): void => {
    runSequence.current += 1
    setRunning(null)
    setBusyId(null)
    setRunError(null)
    setExpanded(false)
    setFramePrefs(null)
  }

  const run = async (script: CharacterScriptView): Promise<void> => {
    const sequence = runSequence.current + 1
    runSequence.current = sequence
    setRunning(null)
    setRunError(null)
    setFramePrefs(null)
    setBusyId(script.id)
    const token = crypto.randomUUID()
    try {
      const document = await readCharacterScriptDocument(
        name,
        script.id,
        token,
        readFrontendStorage(name)
      )
      if (runSequence.current !== sequence) {
        return
      }
      setRunning({ id: script.id, name: script.name, html: document.html, token })
    } catch (error) {
      if (runSequence.current === sequence) {
        setRunError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (runSequence.current === sequence) {
        setBusyId(null)
      }
    }
  }

  const close = (): void => {
    stop()
    onClose()
  }

  return (
    <Modal
      title={t('characterScriptsTitle', { name: displayName })}
      closable={true}
      className={styles.dialog}
      mainClassName={styles.main}
      onClose={close}
      footer={
        <Button variant="outlined" size="m" onClick={close}>
          {t('close')}
        </Button>
      }
    >
      <div className={styles.body} data-testid="card-scripts-dialog">
        <p className={styles.hint}>{t('scriptSandboxHint')}</p>
        {scripts.value === null ? (
          <LoadStatus error={scripts.error} onRetry={scripts.reload} />
        ) : scripts.value.scripts.length === 0 ? (
          <p className={styles.empty} data-testid="scripts-empty">
            {t('scriptsEmpty')}
          </p>
        ) : (
          <ul className={styles.list}>
            {scripts.value.scripts.map((script) => {
              const active = running?.id === script.id
              return (
                <li key={script.id} className={styles.row} data-testid={`script-row-${script.id}`}>
                  <div className={styles.rowText}>
                    <span className={styles.rowName}>{script.name}</span>
                    {script.info === '' ? null : <span className={styles.rowHint}>{script.info}</span>}
                  </div>
                  <span
                    className={script.enabled ? styles.stateOn : styles.stateOff}
                    data-testid={`script-state-${script.id}`}
                  >
                    {script.enabled ? t('libraryEnabled') : t('scriptDisabled')}
                  </span>
                  <Button
                    variant={active ? 'outlined' : 'primary'}
                    size="s"
                    disabled={busyId !== null}
                    data-testid={`script-run-${script.id}`}
                    onClick={() => {
                      if (active) {
                        stop()
                      } else {
                        void run(script)
                      }
                    }}
                  >
                    {active ? <IconStop16 /> : <IconPlay16 />}
                    {active ? t('scriptStop') : t('scriptRun')}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {runError === null ? null : (
          <p className={styles.error} role="alert" data-testid="script-run-error">
            {t('scriptRunFailed', { message: runError })}
          </p>
        )}
        {running === null ? null : (
          <div className={styles.preview} data-testid="script-preview">
            <div className={styles.previewToolbar}>
              <span className={styles.previewTitle}>{running.name}</span>
              <span className={styles.previewHint}>{t('scriptPreview')}</span>
              <span className={styles.toolbarSpacer} />
              <Button
                variant="outlined"
                size="s"
                data-testid="script-expand"
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? t('scriptCollapse') : t('scriptExpand')}
              </Button>
              <Button variant="outlined" size="s" data-testid="script-stop" onClick={stop}>
                <IconStop16 />
                {t('scriptStop')}
              </Button>
            </div>
            <iframe
              ref={frameRef}
              className={expanded ? styles.frameExpanded : styles.frame}
              data-testid="script-frame"
              title={running.name}
              sandbox="allow-scripts allow-modals allow-forms"
              referrerPolicy="no-referrer"
              srcDoc={running.html}
              style={
                framePrefs === null
                  ? undefined
                  : {
                      display: framePrefs.hidden ? 'none' : undefined,
                      // The user's Expand toggle outranks a card-requested height.
                      height:
                        expanded || framePrefs.height === null
                          ? undefined
                          : `${String(framePrefs.height)}px`,
                    }
              }
              onLoad={() => {
                // The prelude may have posted its first requests before this
                // document's listener existed; a pushed snapshot closes the gap.
                void bridgeRef.current?.refresh()
              }}
            />
          </div>
        )}
      </div>
    </Modal>
  )
}