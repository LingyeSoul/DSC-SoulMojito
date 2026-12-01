/** Chats section of the full panel: the owner's chat list with the shell's chat actions. */
import { useEffect, useState } from 'react'
import type { ChatSummaryView } from '@dsc/contracts'
import { useTranslate } from '../../../i18n/index.js'
import { deleteChat, duplicateChat, exportChat } from '../../../services/chat/actions.js'
import {
  selectGroup,
  selectCharacter,
  openChat,
  refreshChatList,
  useChatStore,
} from '../../../services/chat/store.js'
import { useSettings } from '../../../services/settings.js'
import { formatChatTime } from '../../../utils/datetime.js'
import { Button } from '../../base/Button.js'
import { ConfirmDialog } from '../../base/ConfirmDialog.js'
import { EmptyState } from '../../base/EmptyState.js'
import { IconButton } from '../../base/IconButton.js'
import { IconMessage16, IconCopy16, IconExport16, IconTrash16 } from '../../base/icons-extra.js'
import { RenameChatDialog } from '../../chat/RenameChatDialog.js'
import { LoadStatus } from '../../base/LoadStatus.js'
import { SearchField } from '../../base/SearchField.js'
import { Select } from '../../base/Select.js'
import styles from './ChatsSection.module.css'

/** One owner's chats, plus the owner picker that decides which list is shown. */
export const ChatsSection = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const characters = useChatStore((state) => state.characters)
  const groups = useChatStore((state) => state.groups)
  const activeCharacter = useChatStore((state) => state.activeCharacter)
  const chats = useChatStore((state) =>
    state.activeCharacter === null ? [] : (state.chatLists[state.activeCharacter] ?? [])
  )
  const [filter, setFilter] = useState('')
  const [renaming, setRenaming] = useState<ChatSummaryView | null>(null)
  const [deleting, setDeleting] = useState<ChatSummaryView | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const owners = [
    ...groups.map((group) => ({ value: group.name, label: group.name })),
    ...characters.map((character) => ({ value: character.name, label: character.nickname })),
  ]
  const owner = activeCharacter ?? ''

  useEffect(() => {
    if (owner === '') {
      return undefined
    }
    let active = true
    setLoading(true)
    setError(null)
    void refreshChatList(owner)
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [owner])

  const visible =
    filter.trim() === ''
      ? chats
      : chats.filter((chat) =>
          `${chat.title} ${chat.excerpt}`.toLowerCase().includes(filter.trim().toLowerCase())
        )

  const changeOwner = (name: string): void => {
    if (groups.some((group) => group.name === name)) {
      selectGroup(name)
    } else {
      selectCharacter(name)
    }
  }

  return (
    <div className={styles.body} data-testid="full-panel-chats">
      <div className={styles.toolbar}>
        <Select
          value={owner}
          options={owners}
          onChange={changeOwner}
          placeholder={t('fullPanelCurrentOwner')}
          ariaLabel={t('fullPanelCurrentOwner')}
          testId="full-panel-chat-owner"
          disabled={owners.length === 0}
        />
        <SearchField
          value={filter}
          onChange={setFilter}
          placeholder={t('fullPanelSearchChats')}
          ariaLabel={t('fullPanelSearchChats')}
          testId="full-panel-chat-search"
        />
      </div>
      {error === null ? null : (
        <LoadStatus error={error} onRetry={() => void refreshChatList(owner)} />
      )}
      {loading && chats.length === 0 ? <LoadStatus error={null} onRetry={() => undefined} /> : null}
      {!loading && visible.length === 0 ? (
        <EmptyState
          icon={<IconMessage16 />}
          title={t('fullPanelChatsEmpty')}
          description={t('fullPanelChatsHint')}
          actions={null}
        />
      ) : (
        <ul className={styles.list}>
          {visible.map((chat) => (
            <li key={chat.chatId} className={styles.row}>
              <button
                type="button"
                className={styles.open}
                onClick={() => {
                  openChat(chat.chatId)
                }}
              >
                <span className={styles.title}>{chat.title === '' ? chat.chatId : chat.title}</span>
                <span className={styles.meta}>
                  {formatChatTime(chat.updatedAt, locale)} ·{' '}
                  {t('chatCount', { count: chat.messageCount })}
                </span>
                <span className={styles.excerpt}>{chat.excerpt}</span>
              </button>
              <div className={styles.actions}>
                <Button variant="outlined" size="s" onClick={() => openChat(chat.chatId)}>
                  {t('fullPanelOpenChat')}
                </Button>
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconCopy16 />}
                  tooltip={t('duplicate')}
                  onClick={() =>
                    void duplicateChat({ character: chat.character, chatId: chat.chatId })
                  }
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconExport16 />}
                  tooltip={t('exportFile')}
                  onClick={() =>
                    void exportChat({ character: chat.character, chatId: chat.chatId })
                  }
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('delete')}
                  onClick={() => setDeleting(chat)}
                />
                <Button variant="outlined" size="s" onClick={() => setRenaming(chat)}>
                  {t('rename')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {renaming === null ? null : (
        <RenameChatDialog
          chatId={renaming.chatId}
          initialTitle={renaming.title}
          onClose={() => setRenaming(null)}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('actionDeleteChat')}
        description={t('deleteChatBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          const target = deleting
          setDeleting(null)
          if (target !== null) {
            void deleteChat({ character: target.character, chatId: target.chatId })
          }
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
