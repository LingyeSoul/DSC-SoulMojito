import clsx from 'clsx'
import { useEffect, useState } from 'react'
import type { ChatMessageView } from '@dsc/contracts'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  branchChat,
  continueReply,
  getOpenTarget,
  moveMessage,
  openChat,
  regenerateReply,
  setMessageHidden,
  useChatStore,
} from '../../services/chat/store.js'
import { copyText } from '../../utils/clipboard.js'
import { formatClock } from '../../utils/datetime.js'
import { showToast } from '../base/toastState.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Menu, type MenuOption } from '../base/Menu.js'
import { IconCheckOutline16, IconCopyOutline16, IconEllipsisOutline16 } from '../base/icons.js'
import {
  IconChevronDown16,
  IconChevronUp16,
  IconEye16,
  IconEyeOff16,
  IconPencil16,
  IconRefresh16,
  IconSplit16,
  IconTrash16,
  IconWand16,
} from '../base/icons-extra.js'
import { MessageUsage } from './MessageUsage.js'
import { RewriteDialog } from './RewriteDialog.js'
import { SwipeBar } from './SwipeBar.js'
import styles from './MessageActions.module.css'

interface MessageActionsProps {
  readonly message: ChatMessageView
  /** The last reply owns the controls that write new text. */
  readonly isLast: boolean
  readonly busy: boolean
  /** True on a character message: in-flow rows keep the reading edge (the avatar gutter). */
  readonly readingEdge: boolean
  readonly onEdit: () => void
  readonly onDelete: () => void
}

const COPY_RESET_DELAY = 1000

/** The row under a message: versions, copy, edit, hide, and the less common actions in a menu. */
export const MessageActions = ({
  message,
  isLast,
  busy,
  readingEdge,
  onEdit,
  onDelete,
}: MessageActionsProps) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  const messageCount = useChatStore((state) =>
    state.activeId === null ? 0 : (state.chats[state.activeId]?.messages.length ?? 0)
  )
  const [copied, setCopied] = useState(false)
  const [rewriting, setRewriting] = useState(false)
  const clock = formatClock(message.sendDate, locale)
  const hasSwipes = message.swipes.length > 1
  const alwaysVisible = isLast && !message.isHidden

  useEffect(() => {
    if (!copied) {
      return
    }
    const timer = setTimeout(() => setCopied(false), COPY_RESET_DELAY)
    return () => clearTimeout(timer)
  }, [copied])

  const more: MenuOption[] = [
    ...(isLast && !message.isUser
      ? [
          {
            key: 'rewrite',
            label: t('rewrite'),
            icon: <IconWand16 />,
            disabled: busy,
            testId: 'message-rewrite',
            onSelect: () => setRewriting(true),
          },
        ]
      : []),
    ...(message.index > 0
      ? [
          {
            key: 'moveUp',
            label: t('moveUp'),
            icon: <IconChevronUp16 />,
            onSelect: () => void moveMessage(message.index, -1),
          },
        ]
      : []),
    ...(message.index < messageCount - 1
      ? [
          {
            key: 'moveDown',
            label: t('moveDown'),
            icon: <IconChevronDown16 />,
            onSelect: () => void moveMessage(message.index, 1),
          },
        ]
      : []),
    {
      key: 'branch',
      label: t('branchHere'),
      icon: <IconSplit16 />,
      onSelect: () => {
        const target = getOpenTarget()
        if (target === null) {
          return
        }
        void branchChat(target, message.index).then((summary) => {
          if (summary !== null) {
            openChat(summary.chatId)
          }
        })
      },
    },
    { key: 'delete', label: t('delete'), icon: <IconTrash16 />, danger: true, onSelect: onDelete },
  ]

  return (
    <div
      className={clsx(
        styles.actions,
        alwaysVisible && styles.always,
        readingEdge && styles.readingEdge
      )}
      data-testid="message-actions"
    >
      {/* A character message shows its time next to the name; a user bubble has no header, so its time sits here. */}
      {clock === '' || !message.isUser ? null : (
        <time className={styles.time} dateTime={message.sendDate}>
          {clock}
        </time>
      )}
      {!message.isUser && (hasSwipes || isLast) ? (
        <SwipeBar
          messageIndex={message.index}
          swipeId={message.swipeId}
          swipeCount={message.swipes.length}
          canGenerate={isLast}
          disabled={busy}
          onGenerate={() => void regenerateReply()}
        />
      ) : null}
      {isLast && !message.isUser ? (
        <Button
          variant="outlined"
          size="s"
          className={styles.continue}
          disabled={busy}
          onClick={() => void continueReply()}
        >
          {t('continue')}
        </Button>
      ) : null}
      {isLast && message.isUser ? (
        <IconButton
          icon={<IconRefresh16 />}
          tooltip={t('regenerate')}
          tooltipPlacement="top"
          disabled={busy}
          data-testid="regenerate-message"
          onClick={() => void regenerateReply()}
        />
      ) : null}
      <span className={styles.secondary}>
        <IconButton
          icon={copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
          tooltip={t('copy')}
          tooltipPlacement="top"
          onClick={() => {
            void copyText(message.displayText).then((ok) => {
              if (ok) {
                setCopied(true)
              } else {
                showToast({ key: 'copyFailed' })
              }
            })
          }}
        />
        <IconButton
          icon={<IconPencil16 />}
          tooltip={t('edit')}
          tooltipPlacement="top"
          disabled={busy}
          onClick={onEdit}
        />
        <IconButton
          icon={message.isHidden ? <IconEye16 /> : <IconEyeOff16 />}
          tooltip={message.isHidden ? t('unhide') : t('hide')}
          tooltipPlacement="top"
          disabled={busy}
          onClick={() => void setMessageHidden(message.index, !message.isHidden)}
        />
        <Menu options={more}>
          {({ open }) => (
            <IconButton
              icon={<IconEllipsisOutline16 />}
              aria-label={t('messageActions')}
              aria-haspopup="menu"
              aria-expanded={open}
              data-testid="message-actions-menu"
              disabled={busy}
            />
          )}
        </Menu>
      </span>
      {!message.isUser && !isMobile ? <MessageUsage message={message} /> : null}
      {rewriting ? <RewriteDialog open onClose={() => setRewriting(false)} /> : null}
    </div>
  )
}
