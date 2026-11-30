import clsx from 'clsx'
import { lazy, Suspense, useMemo, useState } from 'react'
import type { CharacterScriptView, ChatMessageView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { deleteMessage, editMessage, setMessageHidden, type ChatRun } from '../../services/chat/store.js'
import { formatClock } from '../../utils/datetime.js'
import { Avatar } from '../base/Avatar.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { IconButton } from '../base/IconButton.js'
import { IconEye16 } from '../base/icons-extra.js'
import { Markdown } from '../markdown/Markdown.js'
import { AutoGrowTextArea } from '../chatInput/AutoGrowTextArea.js'
import { extractFrontendDocuments, stripFrontendDocuments } from '../frontend/frontendDocuments.js'
import { MessageActions } from './MessageActions.js'
import { AgentTrace } from './AgentTrace.js'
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
  /** Card that owns the chat; null disables the helper bridge (group floors). */
  readonly character: string | null
  readonly chatId: string
  /** Enabled card scripts when this row hosts the shared frontend; empty otherwise. */
  readonly hostScripts: readonly CharacterScriptView[]
  /** Chat-state signature; the host frame refreshes its helper snapshot when it changes. */
  readonly refreshKey: string
  /** Speaker of a group reply; null keeps the single-character name. */
  readonly speakerName?: string | null
  /** Avatar of that speaker; null draws the initial. */
  readonly speakerAvatarUrl?: string | null
}

const EDIT_MIN_ROWS = 3
const EDIT_MAX_ROWS = 14
const NO_SCRIPTS: readonly CharacterScriptView[] = []
// The JSR prelude and helper bridge are only needed when a frontend appears;
// keeping them out of the first bundle protects the chat shell's initial load.
const FrontendFrame = lazy(async () => ({
  default: (await import('../frontend/FrontendFrame.js')).FrontendFrame,
}))

/** One message of the transcript: who spoke, the reply, the ordered trace, and the actions below it. */
export const MessageItem = ({
  message,
  streamed,
  pending,
  isLast,
  busy,
  avatarUrl,
  characterName,
  character,
  chatId,
  hostScripts,
  refreshKey,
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
  const streaming = streamed !== null && streamed.text !== ''
  const text = streamed === null ? message.displayText : streamed.text
  // A live run owns its trace until it finishes; afterwards the stored reply carries it.
  const trace = streamed === null ? message.trace : streamed.trace
  const thinking = streamed !== null && streamed.text === ''
  const waiting = streamed !== null && streamed.text === '' && trace.length === 0
  const clock = formatClock(message.sendDate, locale)
  const displayName = speakerName == null ? characterName : speakerName
  const displayAvatar = speakerName == null ? avatarUrl : (speakerAvatarUrl ?? null)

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
  // A settled character reply that carries complete HTML documents gets the
  // sandbox; a streaming or pending row keeps the Markdown source. Prose around
  // the fences stays outside. The object identity is kept stable so a sibling
  // row's stream does not rebuild a large srcdoc.
  const frontend = useMemo(
    () => (streamed === null && !pending && isCharacter ? extractFrontendDocuments(text) : []),
    [streamed, pending, isCharacter, text]
  )
  const prose = useMemo(
    () => (frontend.length === 0 ? text : stripFrontendDocuments(text)),
    [frontend, text]
  )
  // The largest frame is the card's main panel, not an action strip emitted
  // with it. Scripts and snapshot refreshes attach to that document.
  const frontendHostIndex = useMemo(() => {
    if (frontend.length === 0) {
      return -1
    }
    let best = 0
    for (let index = 1; index < frontend.length; index += 1) {
      if ((frontend[index]?.html.length ?? 0) > (frontend[best]?.html.length ?? 0)) {
        best = index
      }
    }
    return best
  }, [frontend])
  const collapsedHidden = message.isHidden && !revealed

  return (
    <article
      className={clsx(
        styles.message,
        isCharacter && styles.character,
        message.isUser && styles.user,
        message.isUser && !message.isHidden && !isLast && !pending && styles.userSettled,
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
          <AgentTrace
            trace={trace}
            live={streamed !== null}
            thinking={thinking}
            className={isCharacter ? styles.trace : null}
          />
          <div
            className={clsx(styles.body, message.isUser && styles.bubble, streaming && styles.streaming)}
            data-testid={`message-body-${String(message.index)}`}
          >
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
            ) : text === '' ? null : (
              <>
                {prose === '' ? null : (
                  <Markdown
                    content={prose}
                    loading={streaming}
                    cacheKey={`${pending ? 'pending' : 'm'}${String(message.index)}s${String(message.swipeId)}`}
                    className={styles.prose}
                    disableLink={false}
                  />
                )}
                {frontend.length === 0 ? null : (
                  <Suspense fallback={null}>
                    <div className={clsx(styles.frontends, prose !== '' && styles.frontendsAfterProse)}>
                      {frontend.map((document, documentIndex) => (
                        <FrontendFrame
                          key={`frontend-${String(documentIndex)}`}
                          frontend={document}
                          token={`frontend-${character ?? 'none'}-${chatId}-${String(message.index)}-${String(message.swipeId)}-${String(documentIndex)}`}
                          messageId={message.index}
                          character={character}
                          scripts={documentIndex === frontendHostIndex ? hostScripts : NO_SCRIPTS}
                          refreshKey={documentIndex === frontendHostIndex ? refreshKey : ''}
                        />
                      ))}
                    </div>
                  </Suspense>
                )}
              </>
            )}
          </div>
          {pending || editing ? null : (
            <MessageActions
              message={message}
              isLast={isLast}
              busy={busy}
              readingEdge={isCharacter}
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
