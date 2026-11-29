import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { switchGreeting } from '../../services/chat/store.js'
import { excerpt } from '../../utils/excerpt.js'
import { Button } from '../base/Button.js'
import { IconCheck16 } from '../base/icons-extra.js'
import { Modal } from '../base/Modal.js'
import styles from './SwitchGreetingDialog.module.css'

const OPENING_LENGTH = 160

/** Lists the opening lines of the open chat; choosing one switches the first message to it. */
export const SwitchGreetingDialog = ({
  greetings,
  currentIndex,
  onClose,
}: {
  readonly greetings: readonly string[]
  readonly currentIndex: number
  readonly onClose: () => void
}) => {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)

  const choose = async (index: number): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    // A failed call is reported by the action itself; the dialog stays open for another choice.
    const switched = await switchGreeting(index)
    setBusy(false)
    if (switched) {
      onClose()
    }
  }

  return (
    <Modal
      title={t('switchOpeningTitle')}
      closable={!busy}
      dismissible={!busy}
      onClose={onClose}
      footer={
        <Button variant="outlined" size="m" disabled={busy} onClick={onClose}>
          {t('cancel')}
        </Button>
      }
    >
      <div data-testid="switch-greeting-dialog">
        <ol className={styles.list}>
          {greetings.map((text, index) => {
            const current = index === currentIndex
            return (
              <li key={index}>
                <button
                  type="button"
                  className={styles.option}
                  data-testid={`greeting-option-${String(index)}`}
                  data-current={current ? 'true' : 'false'}
                  aria-current={current ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => void choose(index)}
                >
                  <span className={styles.text}>{excerpt(text, OPENING_LENGTH)}</span>
                  <span className={styles.index}>{String(index + 1)}</span>
                  {current ? (
                    <span className={styles.current}>
                      <IconCheck16 />
                      {t('switchOpeningCurrent')}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ol>
      </div>
    </Modal>
  )
}