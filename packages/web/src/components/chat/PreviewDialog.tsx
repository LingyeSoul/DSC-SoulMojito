import { useState } from 'react'
import type { ChatPreviewResult } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { requestPreview } from '../../services/chat/runs.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { TextArea } from '../base/TextArea.js'
import { Reasoning } from '../ui/reasoning.js'
import styles from './AuxDialogs.module.css'

interface PreviewDialogProps {
  readonly open: boolean
  readonly onClose: () => void
}

/** Runs one zero-side-effect turn for a typed line. */
export const PreviewDialog = ({ open, onClose }: PreviewDialogProps) => {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [result, setResult] = useState<ChatPreviewResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return null
  }

  const submit = async (): Promise<void> => {
    const line = text.trim()
    if (line === '') {
      return
    }
    setBusy(true)
    setError(null)
    try {
      setResult(await requestPreview(line))
    } catch (cause) {
      setError(t('previewFailed', { message: cause instanceof Error ? cause.message : String(cause) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('previewTitle')}
      closable
      className={styles.wide}
      onClose={onClose}
      footer={
        <>
          <Button variant="outlined" size="m" disabled={busy} onClick={onClose}>
            {t('close')}
          </Button>
          <Button size="m" disabled={busy || text.trim() === ''} data-testid="preview-submit" onClick={() => void submit()}>
            {t('previewAction')}
          </Button>
        </>
      }
    >
      <p className={styles.hint}>{t('previewHint')}</p>
      <div className={styles.field}>
        <TextArea
          value={text}
          onChange={setText}
          label={t('previewPlaceholder')}
          ariaLabel={t('previewPlaceholder')}
          hint={null}
          error={null}
          placeholder={t('previewPlaceholder')}
          rows={3}
          minRows={3}
          maxRows={6}
          monospace={false}
          disabled={busy}
          testId="preview-text"
          spellCheck={false}
        />
      </div>
      {error === null ? null : <p className={styles.error}>{error}</p>}
      {result === null ? (
        busy ? <p className={styles.status}>{t('loading')}</p> : <p className={styles.status}>{t('previewEmpty')}</p>
      ) : (
        <section className={styles.resultSection}>
          <h3 className={styles.resultTitle}>{t('previewResultTitle')}</h3>
          <div className={styles.result} data-testid="preview-result">
            {result.text}
          </div>
          {result.reasoning === '' ? null : (
            <div className="glass-scope">
              <Reasoning
                thinking={false}
                defaultOpen={false}
                label={t('reasoning')}
                thinkingLabel={t('reasoningStreaming')}
                previewText={result.reasoning}
                testId="preview-reasoning"
              >
                {result.reasoning}
              </Reasoning>
            </div>
          )}
          {result.warnings.length === 0 ? null : (
            <ul className={styles.warnings}>
              {result.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Modal>
  )
}