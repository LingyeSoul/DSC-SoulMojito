import { useEffect, useState } from 'react'
import type { TurnCandidateView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { requestCandidates } from '../../services/chat/runs.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Spinner } from '../base/Spinner.js'
import { TextArea } from '../base/TextArea.js'
import styles from './AuxDialogs.module.css'

interface CandidatesDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onPick: (text: string) => void
}

/** Generates 3–6 next-message suggestions; picking one only fills the composer. */
export const CandidatesDialog = ({ open, onClose, onPick }: CandidatesDialogProps) => {
  const t = useTranslate()
  const [feedback, setFeedback] = useState('')
  const [items, setItems] = useState<readonly TurnCandidateView[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (nextFeedback: string | null): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const result = await requestCandidates(nextFeedback)
      setItems(result.items)
    } catch (cause) {
      setItems([])
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) {
      setFeedback('')
      void load(null)
    }
    // The dialog owns one request per opening; feedback changes only take effect on refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) {
    return null
  }

  return (
    <Modal
      title={t('candidatesTitle')}
      closable
      className={styles.dialog}
      onClose={onClose}
      footer={
        <>
          <Button variant="outlined" size="m" disabled={loading} onClick={onClose}>
            {t('close')}
          </Button>
          <Button
            size="m"
            disabled={loading}
            data-testid="candidates-refresh"
            onClick={() => void load(feedback.trim() === '' ? null : feedback.trim())}
          >
            {t('candidatesRefresh')}
          </Button>
        </>
      }
    >
      <p className={styles.hint}>{t('candidatesHint')}</p>
      <div className={styles.field}>
        <TextArea
          value={feedback}
          onChange={setFeedback}
          label={t('candidatesFeedback')}
          ariaLabel={t('candidatesFeedback')}
          hint={null}
          error={null}
          placeholder={t('rewritePlaceholder')}
          rows={2}
          minRows={2}
          maxRows={4}
          monospace={false}
          disabled={loading}
          testId="candidates-feedback"
          spellCheck={false}
        />
      </div>
      {loading ? (
        <div className={styles.status} data-testid="candidates-loading">
          <Spinner size={16} label={t('candidatesLoading')} />
          <span>{t('candidatesLoading')}</span>
        </div>
      ) : null}
      {error === null ? null : (
        <p className={styles.error} data-testid="candidates-error">
          {t('candidatesFailed', { message: error })}
        </p>
      )}
      {!loading && error === null && items.length === 0 ? (
        <p className={styles.status}>{t('candidatesEmpty')}</p>
      ) : null}
      <ul className={styles.candidates} data-testid="candidates-list">
        {items.map((candidate, index) => (
          <li key={`${String(index)}-${candidate.text}`}>
            <button
              type="button"
              className={styles.candidate}
              data-testid={`candidate-${String(index)}`}
              onClick={() => {
                onPick(candidate.text)
                onClose()
              }}
            >
              <span className={styles.kind}>
                {t(candidate.kind === 'scene' ? 'candidatesKindScene' : 'candidatesKindAction')}
              </span>
              <span>{candidate.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}