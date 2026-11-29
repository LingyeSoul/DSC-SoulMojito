import clsx from 'clsx'
import { useEffect, useMemo, useState } from 'react'
import type { ChatMessageView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { deleteMessage, editMessage, setMessageHidden, type ChatRun } from '../../services/chat/store.js'
import { formatClock } from '../../utils/datetime.js'
import { Avatar } from '../base/Avatar.js'
import { Button } from '../base/Button.js'
import { Collapsible } from '../base/Collapsible.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { IconButton } from '../base/IconButton.js'
import { IconEye16 } from '../base/icons-extra.js'
import { Markdown } from '../markdown/Markdown.js'
import { AutoGrowTextArea } from '../chatInput/AutoGrowTextArea.js'
import { detectFrontendDocument } from '../frontend/detectFrontendDocument.js'
import { FrontendFrame } from '../frontend/FrontendFrame.js'
import { MessageActions } from './MessageActions.js'
import { ToolActivity } from './ToolActivity.js'
import styles from './MessageItem.module.css'

interface MessageItemProps {
  readonly message: ChatMessageView
  /** The run streaming into this row; null once the message is settled. */
  readonly streamed: ChatRun | null
  /** True while the row exists only in the page, before the runtime stored it. */
  readonly pending: boolean
  readonly isLast: boolean
  readonly busy: boolean
  readonly avatarUrl: string | null
  readonly characterName: string
  /** Speaker of a group reply; null keeps the single-character name. */
  readonly speakerName?: string | null
  /** Avatar of that speaker; null draws the initial. */
  readonly speakerAvatarUrl?: string | null
}

const EDIT_MIN_ROWS = 3
const EDIT_MAX_ROWS = 14

/** One message of the transcript: who spoke, the text, its reasoning, and the actions below it. */
export const MessageItem = ({
  message,
  streamed,
  pending,
  isLast,
  busy,
  avatarUrl,
  characterName,
  speakerName,
  speakerAvatarUrl,
}: MessageItemProps) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const reasoningStreaming = streamed !== null && streamed.reasoning !== ''
  const [reasoningOpen, setReasoningOpen] = useState(reasoningStreaming)
  const streaming = streamed !== null && streamed.text !== ''
  const waiting = streamed !== null && streamed.text === '' && streamed.reasoning === ''
  const text = streamed === null ? message.displayText : streamed.text
  const reasoning = streamed === null ? message.reasoning : streamed.reasoning || message.reasoning
  // A live run owns its calls until it finishes; afterwards the stored reply carries them.
  const tools = streamed === null ? message.tools : streamed.tools
  const clock = formatClock(message.sendDate, locale)
  const displayName = speakerName == null ? characterName : speakerName
  const displayAvatar = speakerName == null ? avatarUrl : (speakerAvatarUrl ?? null)

  // Reasoning shows while it streams and folds away once the reply is complete.
  useEffect(() => {
    if (reasoningStreaming) {
      setReasoningOpen(true)
    }
  }, [reasoningStreaming])

  const save = async (): Promise<void> => {
    if (saving || draft.trim() === '') {
      return
    }
    setSaving(true)
    const saved = await editMessage(message.index, draft, null)
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }

  const isCharacter = !message.isUser && !message.isSystem
  // A settled character reply that is (or wraps) a complete HTML document gets
  // the sandbox; a streaming or pending row keeps the Markdown source. The
  // object identity is kept stable so a sibling row's stream does not rebuild
  // a large srcdoc.
  const frontend = useMemo(
    () => (streamed === null && !pending && isCharacter ? detectFrontendDocument(text) : null),
    [streamed, pending, isCharacter, text]
  )
  const collapsedHidden = message.isHidden && !revealed

  return (
    <article
      className={clsx(
        styles.message,
        isCharacter && styles.character,
        message.isUser && styles.user,
        message.isSystem && styles.system,
        pending && styles.pending
      )}
      data-testid={`message-${String(message.index)}`}
      data-message-row="true"
    >
      {collapsedHidden ? (
        <div className={styles.hiddenBar}>
          <span>{t('hiddenMessage')}</span>
          <Button variant="outlined" size="s" onClick={() => setRevealed(true)}>
            {t('reveal')}
          </Button>
          <IconButton
            icon={<IconEye16 />}
            tooltip={t('unhide')}
            tooltipPlacement="top"
            disabled={busy}
            onClick={() => void setMessageHidden(message.index, false)}
          />
        </div>
      ) : (
        <>
          {message.isHidden ? (
            <div className={styles.hiddenNote}>
              <span>{t('hiddenMessage')}</span>
              <button type="button" className={styles.hiddenAction} onClick={() => setRevealed(false)}>
                {t('collapse')}
              </button>
            </div>
          ) : null}
          {isCharacter ? (
            <header className={styles.identity}>
              <Avatar name={displayName} src={displayAvatar} size={32} hue={null} shape="rounded" />
              <span className={styles.name} data-testid="message-speaker">{displayName}</span>
              {clock === '' ? null : (
                <time className={styles.time} dateTime={message.sendDate}>
                  {clock}
                </time>
              )}
            </header>
          ) : null}
          <div
            className={clsx(styles.body, message.isUser && styles.bubble, streaming && styles.streaming)}
            data-testid={`message-body-${String(message.index)}`}
          >
            {reasoning === null || reasoning === '' ? null : (
              <Collapsible
                summary={
                  <span className={clsx(styles.reasoningTitle, reasoningStreaming && styles.reasoningLive)}>
                    {reasoningStreaming ? t('reasoningStreaming') : t('reasoning')}
                  </span>
                }
                open={reasoningOpen}
                onOpenChange={setReasoningOpen}
                testId="reasoning"
              >
                <div className={styles.reasoningBody}>{reasoning}</div>
              </Collapsible>
            )}
            {editing ? (
              <div className={styles.editor}>
                <AutoGrowTextArea
                  value={draft}
                  onChange={setDraft}
                  placeholder={t('inputPlaceholder')}
                  ariaLabel={t('editMessageTitle')}
                  minRows={EDIT_MIN_ROWS}
                  maxRows={EDIT_MAX_ROWS}
                  disabled={saving}
                  testId="edit-message-input"
                  onKeyDown={null}
                  autoFocus
                />
                <div className={styles.editorActions}>
                  <Button variant="outlined" size="s" disabled={saving} onClick={() => setEditing(false)}>
                    {t('cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    size="s"
                    disabled={saving || draft.trim() === ''}
                    data-testid="save-message-edit"
                    onClick={() => void save()}
                  >
                    {t('save')}
                  </Button>
                </div>
              </div>
            ) : waiting ? (
              <div className={styles.waiting} role="status" aria-label={t('generating')}>
                <span />
                <span />
                <span />
              </div>
            ) : text === '' ? null : frontend !== null ? (
              <FrontendFrame frontend={frontend} />
            ) : (
              <Markdown
                content={text}
                loading={streaming}
                cacheKey={`${pending ? 'pending' : 'm'}${String(message.index)}s${String(message.swipeId)}`}
                className={styles.prose}
                disableLink={false}
              />
            )}
          </div>
          <ToolActivity steps={tools} live={streamed !== null} />
          {pending ? null : (
            <MessageActions
              message={message}
              isLast={isLast}
              busy={busy}
              className={isCharacter ? styles.characterActions : undefined}
              onEdit={() => {
                setDraft(message.text)
                setEditing(true)
              }}
              onDelete={() => setConfirmDelete(true)}
            />
          )}
        </>
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={t('deleteMessageTitle')}
        description={t('deleteMessageBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={async () => {
          setConfirmDelete(false)
          await deleteMessage(message.index)
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </article>
  )
}
