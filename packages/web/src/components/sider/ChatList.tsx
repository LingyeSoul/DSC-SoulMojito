import clsx from 'clsx'
import { useRef, useState } from 'react'
import type { ChatSummaryView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  checkpointChat,
  deleteChat,
  duplicateChat,
  exportChat,
  importChat,
  openChat,
  useChatStore,
} from '../../services/chat/store.js'
import { formatChatTime } from '../../utils/datetime.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { RenameChatDialog } from '../chat/RenameChatDialog.js'
import { IconEllipsisOutline16 } from '../base/icons.js'
import { IconArchive16, IconCopy16, IconExport16, IconImport16, IconPencil16, IconSplit16, IconTrash16 } from '../base/icons-extra.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './ChatList.module.css'

const CHAT_PREVIEW_LIMIT = 10

/** One chat of the active character: its title or date, lineage badges, and a menu of chat actions. */
export const ChatRow = ({ summary, active }: { summary: ChatSummaryView; active: boolean }) => {
  const t = useTranslate()
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const locale = useSettings((state) => state.locale)
  const date = formatChatTime(summary.updatedAt, locale)
  // A named chat leads with its name, an unnamed one with its latest line; the bare
  // date is only the fallback for a chat with neither.
  const headline = summary.title !== '' ? summary.title : summary.excerpt !== '' ? summary.excerpt : date
  return (
    <div className={clsx(styles.row, active && styles.rowActive)}>
      <button
        type="button"
        className={styles.main}
        aria-current={active ? 'true' : undefined}
        onClick={() => {
          openChat(summary.chatId)
          closeMobileSider()
        }}
      >
        <span className={styles.title}>{headline}</span>
        {summary.title !== '' || summary.excerpt !== '' ? (
          <span className={styles.date}>{date}</span>
        ) : null}
        {summary.bookmarkLink !== null ? (
          <span className={styles.badge} title={t('branchBadge')}>
            <IconSplit16 />
          </span>
        ) : null}
        {summary.checkpointParent !== null ? (
          <span className={styles.badge} title={t('checkpointBadge')}>
            <IconArchive16 />
          </span>
        ) : null}
      </button>
      <span onClick={(event) => event.stopPropagation()}>
        <Menu
          options={[
            { key: 'rename', label: t('renameChat'), icon: <IconPencil16 />, onSelect: () => setRenaming(true) },
            { key: 'duplicate', label: t('duplicate'), icon: <IconCopy16 />, onSelect: () => void duplicateChat(summary) },
            { key: 'checkpoint', label: t('checkpoint'), icon: <IconArchive16 />, onSelect: () => void checkpointChat(summary) },
            { key: 'export', label: t('exportChat'), icon: <IconExport16 />, onSelect: () => void exportChat(summary) },
            { key: 'delete', label: t('delete'), icon: <IconTrash16 />, danger: true, onSelect: () => setConfirming(true) },
          ]}
        >
          {({ open, toggle }) => <IconButton icon={<IconEllipsisOutline16 />} aria-label={t('chatMenu')} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}
        </Menu>
      </span>
      {renaming ? (
        <RenameChatDialog
          chatId={summary.chatId}
          initialTitle={summary.title}
          onClose={() => setRenaming(false)}
        />
      ) : null}
      <ConfirmDialog
        open={confirming}
        title={t('deleteChatTitle')}
        description={t('deleteChatBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          setBusy(true)
          void deleteChat(summary).finally(() => {
            setBusy(false)
            setConfirming(false)
          })
        }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}

/** The chats of the active character, newest first. */
export const ChatList = () => {
  const t = useTranslate()
  const character = useChatStore((state) => state.activeCharacter)
  const activeId = useChatStore((state) => state.activeId)
  const chats = useChatStore((state) => (character === null ? [] : (state.chatLists[character] ?? [])))
  const [expanded, setExpanded] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const keyOf = (summary: ChatSummaryView): string => `${summary.character}\u0000${summary.chatId}`
  const preview = expanded ? chats : chats.slice(0, CHAT_PREVIEW_LIMIT)
  const activeChat = activeId === null ? undefined : chats.find((summary) => keyOf(summary) === activeId)
  const visible = activeChat !== undefined && !preview.includes(activeChat) ? [...preview, activeChat] : preview
  // The list belongs to a character; with none selected the rail shows only the library and settings.
  if (character === null) {
    return null
  }
  return (
    <section className={styles.section} aria-label={t('chats')}>
      <div className={styles.header}>
        <span className={styles.headerLabel}>{t('chats')}</span>
        {chats.length > 0 ? <span className={styles.count}>{String(chats.length)}</span> : null}
        {character !== null ? (
          <>
            <button
              type="button"
              className={styles.importButton}
              aria-label={t('importChat')}
              title={t('importChat')}
              onClick={() => inputRef.current?.click()}
            >
              <IconImport16 />
            </button>
            <input
              ref={inputRef}
              type="file"
              hidden
              accept=".jsonl,.json"
              data-testid="import-chat"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file && character !== null) {
                  void importChat(character, file)
                }
              }}
            />
          </>
        ) : null}
      </div>
      <div className={styles.list} role="list">
        {visible.map((summary) => {
          const sessionId = keyOf(summary)
          return (
            <div key={sessionId} role="listitem">
              <ChatRow summary={summary} active={sessionId === activeId} />
            </div>
          )
        })}
        {character !== null && chats.length === 0 ? (
          <div className={styles.empty}>
            <p>{t('noChatsYet')}</p>
          </div>
        ) : null}
      </div>
      {chats.length > CHAT_PREVIEW_LIMIT ? (
        <button
          type="button"
          className={styles.more}
          data-testid="chats-show-all"
          onClick={() => setExpanded((current) => !current)}
        >
          {t(expanded ? 'panelShowLess' : 'panelShowMore')}
        </button>
      ) : null}
    </section>
  )
}
