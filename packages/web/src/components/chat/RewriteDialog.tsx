import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { rewriteReply } from '../../services/chat/runs.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { TextArea } from '../base/TextArea.js'
import styles from './AuxDialogs.module.css'

interface RewriteDialogProps {
  readonly open: boolean
  readonly onClose: () => void
}

/** One user instruction for the next version of the last reply. */
export const RewriteDialog = ({ open, onClose }: RewriteDialogProps) => {
  const t = useTranslate()
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return null
  }

  const submit = async (): Promise<void> => {
    const text = feedback.trim()
    if (text === '') {
      setError(t('rewriteEmpty'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const started = await rewriteReply(text)
      if (!started) {
        setError(t('rewriteFailed', { message: 'the last message is not an assistant reply' }))
        return
      }
      setFeedback('')
      onClose()
    } catch (cause) {
      setError(t('rewriteFailed', { message: cause instanceof Error ? cause.message : String(cause) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('rewriteTitle')}
      closable
      className={styles.dialog}
      onClose={onClose}
      footer={
        <>
          <Button variant="outlined" size="m" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button size="m" disabled={busy} data-testid="rewrite-submit" onClick={() => void submit()}>
            {t('rewriteAction')}
          </Button>
        </>
      }
    >
      <p className={styles.hint}>{t('rewriteHint')}</p>
      <div className={styles.field}>
        <TextArea
          value={feedback}
          onChange={setFeedback}
          label={t('rewriteTitle')}
          ariaLabel={t('rewriteTitle')}
          hint={null}
          error={error}
          placeholder={t('rewritePlaceholder')}
          rows={3}
          minRows={3}
          maxRows={6}
          monospace={false}
          disabled={busy}
          testId="rewrite-feedback"
          spellCheck={false}
        />
      </div>
    </Modal>
  )
}