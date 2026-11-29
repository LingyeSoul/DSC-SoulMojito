import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { Button } from './Button.js'
import { Modal } from './Modal.js'
import { Spinner } from './Spinner.js'
import styles from './ConfirmDialog.module.css'

export type ConfirmDialogProps = {
  readonly open: boolean
  readonly title: ReactNode
  readonly description: ReactNode
  readonly confirmLabel: string
  readonly cancelLabel: string
  /** danger asks for a destructive action and starts with focus on Cancel. */
  readonly tone: 'danger' | 'primary'
  /** True while the confirmed action runs: both buttons wait and Esc / overlay no longer cancel. */
  readonly busy: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** Keep Tab inside the dialog: wrap from the last focusable to the first and back. */
const trapTab = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'Tab') {
    return
  }
  const dialog = event.currentTarget.closest('[role="dialog"]')
  if (dialog === null) {
    return
  }
  const focusables = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]
  const first = focusables[0]
  const last = focusables.at(-1)
  if (first === undefined || last === undefined) {
    return
  }
  const active = document.activeElement
  const inside = active !== null && dialog.contains(active)
  const wrapBackward = event.shiftKey && (active === first || !inside)
  const wrapForward = !event.shiftKey && (active === last || !inside)
  if (wrapBackward || wrapForward) {
    event.preventDefault()
    if (wrapBackward) {
      last.focus()
    } else {
      first.focus()
    }
  }
}

/** Modal that asks before an action. Esc and the overlay cancel, unless the action is busy. */
export const ConfirmDialog = (props: ConfirmDialogProps) => {
  const t = useTranslate()
  if (!props.open) {
    return null
  }
  const confirmFirst = props.tone === 'primary'
  const cancel = () => {
    if (!props.busy) {
      props.onCancel()
    }
  }
  return (
    <Modal
      title={props.title}
      closable={false}
      className={styles.dialog}
      onClose={cancel}
      footer={
        <div className={styles.actions} onKeyDown={trapTab}>
          <Button
            type="button"
            variant="outlined"
            size="m"
            block={false}
            data-testid="confirm-cancel"
            disabled={props.busy}
            autoFocus={!confirmFirst}
            onClick={cancel}
          >
            {props.cancelLabel}
          </Button>
          <Button
            type="button"
            variant={props.tone === 'danger' ? 'danger' : 'primary'}
            size="m"
            block={false}
            data-testid="confirm-accept"
            disabled={props.busy}
            autoFocus={confirmFirst}
            onClick={props.onConfirm}
          >
            {props.busy ? <Spinner size={14} label={t('loading')} /> : null}
            {props.confirmLabel}
          </Button>
        </div>
      }
    >
      <div className={styles.description} onKeyDown={trapTab}>
        {props.description}
      </div>
    </Modal>
  )
}
