import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { Button } from './Button.js'
import { Modal } from './Modal.js'
import { TextField } from './TextField.js'

const NAME_MAX_LENGTH = 120

interface RenameDialogProps {
  /** The name as stored; the field starts with it. */
  readonly current: string
  readonly label: string
  readonly testId: string
  /** Resolves once the rename is stored; a rejection keeps the dialog open, the cause already reported. */
  readonly onRename: (next: string) => Promise<void>
  readonly onClose: () => void
}

/** Asks for a new name. Unchanged and blank names are refused here rather than sent. */
export const RenameDialog = ({ current, label, testId, onRename, onClose }: RenameDialogProps) => {
  const t = useTranslate()
  const [name, setName] = useState(current)
  const [busy, setBusy] = useState(false)
  const next = name.trim()
  const unchanged = next === current

  const submit = async (): Promise<void> => {
    if (busy || unchanged || next === '') {
      return
    }
    setBusy(true)
    try {
      await onRename(next)
      onClose()
    } catch {
      // The caller reported the failure with its cause; the dialog stays open so the name is not lost.
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('rename')}
      closable
      onClose={onClose}
      footer={
        <>
          <Button variant="outlined" size="m" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" size="m" disabled={busy || unchanged || next === ''} onClick={() => void submit()}>
            {t('rename')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <TextField
          value={name}
          onChange={setName}
          label={label}
          hint={null}
          error={null}
          placeholder={current}
          type="text"
          name="rename"
          autoComplete="off"
          disabled={busy}
          testId={testId}
          maxLength={NAME_MAX_LENGTH}
        />
      </form>
    </Modal>
  )
}
