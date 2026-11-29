import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { renameChat, useChatStore } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { TextField } from '../base/TextField.js'

const TITLE_MAX_LENGTH = 80

/** Sets the title a chat shows in the list; an empty title returns it to its date. */
export const RenameChatDialog = ({
  chatId,
  initialTitle,
  onClose,
}: {
  chatId: string
  initialTitle: string
  onClose: () => void
}) => {
  const t = useTranslate()
  const character = useChatStore((state) => state.activeCharacter)
  const [title, setTitle] = useState(initialTitle)
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    if (character === null || busy) {
      return
    }
    setBusy(true)
    const saved = await renameChat({ character, chatId }, title.trim())
    setBusy(false)
    if (saved) {
      onClose()
    }
  }

  return (
    <Modal
      title={t('renameChat')}
      closable
      onClose={onClose}
      footer={
        <>
          <Button variant="outlined" size="m" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" size="m" disabled={busy} onClick={() => void submit()}>
            {t('save')}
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
          value={title}
          onChange={setTitle}
          label={t('chatTitleLabel')}
          hint={t('chatTitlePlaceholder')}
          error={null}
          placeholder={t('chatTitlePlaceholder')}
          type="text"
          name="chat-title"
          autoComplete="off"
          disabled={busy}
          testId="rename-chat-title"
          maxLength={TITLE_MAX_LENGTH}
        />
      </form>
    </Modal>
  )
}
