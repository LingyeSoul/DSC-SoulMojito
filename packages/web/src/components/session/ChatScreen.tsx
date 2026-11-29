import { useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  checkpointChat,
  deleteChat,
  duplicateChat,
  exportChat,
  selectActiveChat,
  selectActiveCharacter,
  useChatStore,
} from '../../services/chat/store.js'
import { formatChatTime } from '../../utils/datetime.js'
import { Avatar } from '../base/Avatar.js'
import { ErrorBoundary } from '../base/ErrorBoundary.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { IconEllipsisOutline16 } from '../base/icons.js'
import {
  IconArchive16,
  IconCopy16,
  IconExport16,
  IconMenu20,
  IconPanelRight16,
  IconPencil16,
  IconTrash16,
} from '../base/icons-extra.js'
import { Composer } from '../chatInput/Composer.js'
import { RenameChatDialog } from '../chat/RenameChatDialog.js'
import { Transcript } from '../chat/Transcript.js'
import { useCharacterDetail } from '../characters/useCharacterDetail.js'
import { SidePanel } from '../panel/SidePanel.js'
import { toggleSidePanel, useSidePanel } from '../panel/panelState.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import { RenderFailed } from './RenderFailed.js'
import styles from './ChatScreen.module.css'

/** The open chat: who is speaking in the header, the transcript, and the composer. */
export const ChatScreen = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  const chat = useChatStore(selectActiveChat)
  const character = useChatStore(selectActiveCharacter)
  const avatarUrl = useChatStore((state) =>
    state.activeCharacter === null ? null : (state.avatarUrls[state.activeCharacter] ?? null)
  )
  const summary = useChatStore((state) => {
    const sessionId = state.activeId
    const list = state.activeCharacter === null ? undefined : state.chatLists[state.activeCharacter]
    return sessionId === null || list === undefined
      ? null
      : (list.find((entry) => `${entry.character}\u0000${entry.chatId}` === sessionId) ?? null)
  })
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const panelOpen = useSidePanel((state) => state.open)
  const detail = useCharacterDetail(chat === undefined ? null : chat.character)

  if (chat === undefined || character === undefined) {
    return null
  }
  const target = { character: chat.character, chatId: chat.chatId }
  const title =
    summary === null ? '' : summary.title !== '' ? summary.title : formatChatTime(summary.updatedAt, locale)

  return (
    <section className={styles.screen} aria-label={character.nickname}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          {isMobile ? (
            <IconButton
              size="xl"
              tone="primary"
              icon={<IconMenu20 />}
              aria-label={t('expandSidebar')}
              data-testid="open-mobile-sider"
              onClick={openMobileSider}
            />
          ) : null}
          <div className={styles.identity}>
            <Avatar name={character.nickname} src={avatarUrl} size={32} hue={null} shape="rounded" />
            <div className={styles.titles}>
              <h1 className={styles.character} data-testid="active-character">
                {character.nickname}
              </h1>
              <button
                type="button"
                className={styles.chatTitle}
                disabled={busy}
                title={t('renameChat')}
                data-testid="chat-title"
                onClick={() => setRenaming(true)}
              >
                {title === '' ? t('untitledChat') : title}
              </button>
            </div>
          </div>
          <Menu
            options={[
              { key: 'rename', label: t('renameChat'), icon: <IconPencil16 />, onSelect: () => setRenaming(true) },
              { key: 'duplicate', label: t('duplicate'), icon: <IconCopy16 />, onSelect: () => void duplicateChat(target) },
              { key: 'checkpoint', label: t('checkpoint'), icon: <IconArchive16 />, onSelect: () => void checkpointChat(target) },
              { key: 'export', label: t('exportChat'), icon: <IconExport16 />, onSelect: () => void exportChat(target) },
              {
                key: 'panel',
                label: panelOpen ? t('panelClose') : t('panelOpen'),
                icon: <IconPanelRight16 />,
                onSelect: toggleSidePanel,
              },
              { key: 'delete', label: t('delete'), icon: <IconTrash16 />, danger: true, onSelect: () => setConfirming(true) },
            ]}
          >
            {({ toggle }) => (
              <IconButton
                size="m"
                tone="primary"
                icon={<IconEllipsisOutline16 />}
                aria-label={t('chatMenu')}
                data-testid="chat-menu"
                onClick={toggle}
              />
            )}
          </Menu>
        </div>
      </header>
      <div className={styles.stage}>
        <div className={styles.chat}>
          {/* A message that cannot be drawn gives way to a way out; the header, the chat list and the composer stay. */}
          <ErrorBoundary key={chat.chatId} fallback={(error) => <RenderFailed error={error} />}>
            <Transcript />
          </ErrorBoundary>
          <div className={styles.composerWrap}>
            <Composer />
          </div>
        </div>
        {panelOpen ? <SidePanel chat={chat} detail={detail} /> : null}
      </div>
      {renaming ? (
        <RenameChatDialog
          chatId={chat.chatId}
          initialTitle={summary?.title ?? ''}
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
          void deleteChat(target).finally(() => {
            setBusy(false)
            setConfirming(false)
          })
        }}
        onCancel={() => setConfirming(false)}
      />
    </section>
  )
}
