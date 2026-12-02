import { lazy, Suspense, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { useIsMobile, useIsPanelSheet } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  checkpointChat,
  compactChat,
  deleteChat,
  duplicateChat,
  exportChat,
  selectActiveChat,
  selectActiveCharacter,
  selectActiveGroup,
  selectActiveRun,
  useChatStore,
} from '../../services/chat/store.js'
import { formatChatTime } from '../../utils/datetime.js'
import { Avatar } from '../base/Avatar.js'
import { ErrorBoundary } from '../base/ErrorBoundary.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { showToast } from '../base/toastState.js'
import { IconEllipsisOutline16 } from '../base/icons.js'
import {
  IconArchive16,
  IconCopy16,
  IconExport16,
  IconMenu20,
  IconPanelRight16,
  IconPencil16,
  IconScissors16,
  IconSplit16,
  IconTrash16,
  IconWand16,
} from '../base/icons-extra.js'
import { Composer } from '../chatInput/Composer.js'
import { PreviewDialog } from '../chat/PreviewDialog.js'
import { ScriptProgressCard } from '../chat/ScriptProgressCard.js'
import { StatusPanel } from '../chat/StatusPanel.js'
import { RenameChatDialog } from '../chat/RenameChatDialog.js'
import { SwitchGreetingDialog } from '../chat/SwitchGreetingDialog.js'
import { Transcript } from '../chat/Transcript.js'
import { useCharacterDetail } from '../characters/useCharacterDetail.js'
import { PanelSlot } from '../panel/PanelSlot.js'
import { toggleSidePanel, useSidePanel } from '../panel/panelState.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import { RenderFailed } from './RenderFailed.js'
import styles from './ChatScreen.module.css'

const SidePanel = lazy(async () => ({
  default: (await import('../panel/SidePanel.js')).SidePanel,
}))

/** The open chat: who is speaking in the header, the transcript, and the composer. */
export const ChatScreen = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const panelSheet = useIsPanelSheet()
  const locale = useSettings((state) => state.locale)
  const statusPanelPlacement = useSettings((state) => state.statusPanelPlacement)
  const chat = useChatStore(selectActiveChat)
  const character = useChatStore(selectActiveCharacter)
  const groupSummary = useChatStore(selectActiveGroup)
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
  const [switchingOpening, setSwitchingOpening] = useState(false)
  const [confirmingCompact, setConfirmingCompact] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const run = useChatStore(selectActiveRun)
  const panelOpen = useSidePanel((state) => state.open)
  const detail = useCharacterDetail(
    chat === undefined || chat.group !== null ? null : chat.character
  )

  if (chat === undefined) {
    return null
  }
  const isGroup = chat.group !== null
  const ownerName = isGroup
    ? chat.group.name === ''
      ? (groupSummary?.name ?? '')
      : chat.group.name
    : (character?.nickname ?? '')
  if (!isGroup && character === undefined) {
    return null
  }
  const target = { character: chat.character, chatId: chat.chatId }
  const title =
    summary === null
      ? ''
      : summary.title !== ''
        ? summary.title
        : summary.excerpt !== ''
          ? summary.excerpt
          : formatChatTime(summary.updatedAt, locale)
  // Greetings are the swipes of the first message; a chat that has only one cannot switch.
  const opening = chat.messages[0]
  const openings = opening === undefined ? [] : opening.swipes
  const compactBlocked = run !== undefined || compacting

  return (
    <section className={styles.screen} aria-label={ownerName}>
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
            <Avatar
              name={ownerName}
              src={isGroup ? null : avatarUrl}
              size={32}
              hue={null}
              shape="rounded"
            />
            <div className={styles.titles}>
              <h1 className={styles.character} data-testid="active-character">
                {ownerName}
              </h1>
              <button
                type="button"
                className={styles.chatTitle}
                disabled={busy}
                title={t('renameChat')}
                aria-label={t('renameChat')}
                data-testid="chat-title"
                onClick={() => setRenaming(true)}
              >
                <span className={styles.chatTitleText}>
                  {title === '' ? t('untitledChat') : title}
                </span>
                <IconPencil16 />
              </button>
            </div>
          </div>
          <PanelSlot name="conversation.session.header.actions" testId="panel-chat-header" />
          <IconButton
            size="m"
            tone="primary"
            icon={<IconPanelRight16 />}
            tooltip={panelOpen ? t('panelClose') : t('panelOpen')}
            aria-pressed={panelOpen}
            className={panelOpen ? styles.panelToggleActive : undefined}
            data-testid="chat-panel-toggle"
            onClick={toggleSidePanel}
          />
          <Menu
            options={[
              {
                key: 'rename',
                label: t('renameChat'),
                icon: <IconPencil16 />,
                onSelect: () => setRenaming(true),
              },
              {
                key: 'duplicate',
                label: t('duplicate'),
                icon: <IconCopy16 />,
                onSelect: () => void duplicateChat(target),
              },
              {
                key: 'checkpoint',
                label: t('checkpoint'),
                icon: <IconArchive16 />,
                onSelect: () => void checkpointChat(target),
              },
              {
                key: 'export',
                label: t('exportChat'),
                icon: <IconExport16 />,
                onSelect: () => void exportChat(target),
              },
              {
                key: 'switch-opening',
                label: t('switchOpening'),
                icon: <IconSplit16 />,
                disabled: openings.length < 2,
                testId: 'chat-menu-switch-opening',
                onSelect: () => setSwitchingOpening(true),
              },
              {
                key: 'compact',
                label: t('compactContext'),
                icon: <IconScissors16 />,
                disabled: compactBlocked,
                testId: 'chat-menu-compact',
                onSelect: () => setConfirmingCompact(true),
              },
              {
                key: 'preview',
                label: t('preview'),
                icon: <IconWand16 />,
                disabled: run !== undefined,
                testId: 'chat-menu-preview',
                onSelect: () => setPreviewing(true),
              },
              {
                key: 'panel',
                label: panelOpen ? t('panelClose') : t('panelOpen'),
                icon: <IconPanelRight16 />,
                testId: 'chat-menu-panel',
                onSelect: toggleSidePanel,
              },
              {
                key: 'delete',
                label: t('delete'),
                icon: <IconTrash16 />,
                danger: true,
                onSelect: () => setConfirming(true),
              },
            ]}
          >
            {({ open }) => (
              <IconButton
                size="m"
                tone="primary"
                icon={<IconEllipsisOutline16 />}
                aria-label={t('chatMenu')}
                aria-haspopup="menu"
                aria-expanded={open}
                data-testid="chat-menu"
              />
            )}
          </Menu>
        </div>
      </header>
      <div className={styles.stage}>
        <div className={styles.chat} inert={panelOpen && panelSheet}>
          {statusPanelPlacement === 'chat' ? (
            <StatusPanel
              character={chat.character}
              chatId={chat.chatId}
              refreshKey={chat.messages.length}
            />
          ) : null}
          {/* A message that cannot be drawn gives way to a way out; the header, the chat list and the composer stay. */}
          <ErrorBoundary key={chat.chatId} fallback={(error) => <RenderFailed error={error} />}>
            <Transcript />
          </ErrorBoundary>
          <div className={styles.composerWrap}>
            <ScriptProgressCard
              character={chat.character}
              chatId={chat.chatId}
              refreshKey={chat.messages.length}
            />
            <Composer />
          </div>
        </div>
        <Suspense fallback={null}>
          <AnimatePresence>
            {panelOpen ? (
              <SidePanel key="side-panel" chat={chat} detail={isGroup ? null : detail} />
            ) : null}
          </AnimatePresence>
        </Suspense>
      </div>
      {renaming ? (
        <RenameChatDialog
          chatId={chat.chatId}
          initialTitle={summary?.title ?? ''}
          onClose={() => setRenaming(false)}
        />
      ) : null}
      {previewing ? <PreviewDialog open onClose={() => setPreviewing(false)} /> : null}
      {switchingOpening && opening !== undefined ? (
        <SwitchGreetingDialog
          greetings={openings}
          currentIndex={opening.swipeId}
          onClose={() => setSwitchingOpening(false)}
        />
      ) : null}
      <ConfirmDialog
        open={confirmingCompact}
        title={t('compactContextTitle')}
        description={
          <span data-testid="compact-context-description">{t('compactContextBody')}</span>
        }
        confirmLabel={t('compactContextConfirm')}
        cancelLabel={t('cancel')}
        tone="primary"
        busy={compactBlocked}
        onConfirm={() => {
          if (compactBlocked) {
            return
          }
          setCompacting(true)
          void compactChat().then((compacted) => {
            setCompacting(false)
            if (compacted) {
              showToast({ key: 'compactContextDone' })
              setConfirmingCompact(false)
            }
          })
        }}
        onCancel={() => setConfirmingCompact(false)}
      />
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
