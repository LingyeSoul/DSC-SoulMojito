import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { aside as MotionAside } from 'motion/react-m'
import { transition as motionTransition, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import type { CharacterView, ChatView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { IconBrowseOutline16 } from '../base/icons.js'
import {
  IconBraces16,
  IconDatabase16,
  IconGauge16,
  IconGlobe16,
  IconSliders16,
  IconTerminal16,
  IconUser16,
  IconX16,
} from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Tabs, type TabItem } from '../base/Tabs.js'
import {
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
  type PanelTab,
  clampPanelWidth,
  closeSidePanel,
  readPanelWidth,
  writePanelWidth,
} from './panelState.js'
import { BindingsTab } from './BindingsTab.js'
import { ContextTab } from './ContextTab.js'
import { DataBankTab } from './DataBankTab.js'
import { NotesTab } from './NotesTab.js'
import { PromptsTab } from './PromptsTab.js'
import { SessionTab } from './SessionTab.js'
import { SheetTab } from './SheetTab.js'
import { StatusTab } from './StatusTab.js'
import styles from './Panel.module.css'

interface SidePanelProps {
  readonly chat: ChatView
  /** The character card once it is read; null keeps the character tab on its loading state. */
  readonly detail: CharacterView | null
}

/** The panel beside a chat: the character as stored, the chat's notes, its world and preset bindings, and its prompts. */
export const SidePanel = ({ chat, detail }: SidePanelProps) => {
  const t = useTranslate()
  const reduce = useShouldReduceMotion()
  const settings = useChatStore((state) => state.settings)
  const statusPanelPlacement = useSettings((state) => state.statusPanelPlacement)
  const statusInSidePanel = statusPanelPlacement === 'side'
  const [tab, setTab] = useState<PanelTab>('character')
  const [width, setWidth] = useState(readPanelWidth)
  const [resizing, setResizing] = useState(false)
  const [showWidth, setShowWidth] = useState(false)
  const widthRef = useRef(width)
  const widthTimerRef = useRef<number | null>(null)
  const replyCount = chat.messages.filter((message) => !message.isUser && !message.isSystem).length

  const hasNotes =
    chat.notes.notePrompt.trim() !== '' ||
    chat.notes.summary.trim() !== '' ||
    chat.notes.guides.some((guide) => guide.text.trim() !== '')

  const follow = settings?.worldFollowsCharacter ?? true
  const disabledAutoWorlds = settings?.disabledAutoWorlds ?? []
  const linkedWorld = detail?.world?.trim() ?? ''
  const autoWorldOn = follow && linkedWorld !== '' && !disabledAutoWorlds.includes(linkedWorld)
  const activeWorldsCount =
    autoWorldOn && !chat.worlds.includes(linkedWorld)
      ? chat.worlds.length + 1
      : chat.worlds.length

  const variableCount = Object.keys(chat.variables).length
  const contextCount = variableCount + chat.memories.length

  useEffect(() => {
    widthRef.current = width
    const timer = window.setTimeout(() => writePanelWidth(width), 120)
    return () => window.clearTimeout(timer)
  }, [width])

  useEffect(() => {
    const onViewportResize = (): void => setWidth((current) => clampPanelWidth(current))
    window.addEventListener('resize', onViewportResize)
    return () => window.removeEventListener('resize', onViewportResize)
  }, [])

  useEffect(
    () => () => {
      if (widthTimerRef.current !== null) {
        window.clearTimeout(widthTimerRef.current)
      }
    },
    []
  )

  // The status tab disappears when the panel moves back above the chat.
  useEffect(() => {
    if (tab === 'status' && !statusInSidePanel) {
      setTab('character')
    }
  }, [statusInSidePanel, tab])

  const flashWidthReadout = (): void => {
    setShowWidth(true)
    if (widthTimerRef.current !== null) {
      window.clearTimeout(widthTimerRef.current)
    }
    widthTimerRef.current = window.setTimeout(() => setShowWidth(false), 900)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const startX = event.clientX
    const startWidth = widthRef.current
    const body = document.body
    const previousUserSelect = body.style.userSelect
    const previousCursor = body.style.cursor
    body.style.userSelect = 'none'
    body.style.cursor = 'col-resize'
    setResizing(true)
    const move = (moveEvent: PointerEvent): void => {
      setWidth(clampPanelWidth(startWidth + (startX - moveEvent.clientX)))
    }
    const end = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      body.style.userSelect = previousUserSelect
      body.style.cursor = previousCursor
      setResizing(false)
      writePanelWidth(widthRef.current)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>): void => {
    const maximum = clampPanelWidth(PANEL_WIDTH_MAX)
    const next =
      event.key === 'ArrowLeft'
        ? widthRef.current + 16
        : event.key === 'ArrowRight'
          ? widthRef.current - 16
          : event.key === 'Home'
            ? PANEL_WIDTH_MIN
            : event.key === 'End'
              ? maximum
              : null
    if (next === null) {
      return
    }
    event.preventDefault()
    const clamped = clampPanelWidth(next)
    setWidth(clamped)
    writePanelWidth(clamped)
    flashWidthReadout()
  }

  const panelTitle = detail?.card.name.trim() ? detail.card.name : t('panelTitle')
  const statusTab: TabItem<PanelTab> = {
    value: 'status',
    label: t('panelTabStatus'),
    icon: <IconGauge16 />,
  }
  const tabs: readonly TabItem<PanelTab>[] = [
    { value: 'character', label: t('panelTabCharacter'), icon: <IconUser16 /> },
    ...(statusInSidePanel ? [statusTab] : []),
    { value: 'notes', label: t('panelTabNotes'), icon: <IconBrowseOutline16 />, dot: hasNotes },
    {
      value: 'bindings',
      label: t('panelTabBindings'),
      icon: <IconGlobe16 />,
      badge: activeWorldsCount > 0 ? activeWorldsCount : null,
    },
    {
      value: 'dataBank',
      label: t('panelTabDataBank'),
      icon: <IconDatabase16 />,
      badge: chat.dataBankIds.length > 0 ? chat.dataBankIds.length : null,
    },
    {
      value: 'prompts',
      label: t('panelTabPrompts'),
      icon: <IconTerminal16 />,
      badge: replyCount > 0 ? replyCount : null,
    },
    {
      value: 'session',
      label: t('panelTabSession'),
      icon: <IconSliders16 />,
      dot: chat.agentMode,
    },
    {
      value: 'context',
      label: t('panelTabContext'),
      icon: <IconBraces16 />,
      badge: contextCount > 0 ? contextCount : null,
    },
  ]
  const activeTab: PanelTab = tab === 'status' && !statusInSidePanel ? 'character' : tab

  return (
    <MotionAside
      className={styles.panel}
      style={{ '--mo-panel-width': `${width}px` } as CSSProperties}
      aria-label={t('panelOpen')}
      data-testid="side-panel"
      data-width={String(width)}
      data-resizing={resizing ? 'true' : 'false'}
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={reduce ? undefined : { opacity: 0, transition: motionTransition.panelOut }}
      transition={reduce ? motionTransition.instant : motionTransition.panelIn}
    >
      <div
        className={styles.resizer}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('panelResize')}
        aria-valuemin={PANEL_WIDTH_MIN}
        aria-valuemax={clampPanelWidth(PANEL_WIDTH_MAX)}
        aria-valuenow={width}
        tabIndex={0}
        data-testid="panel-resizer"
        onPointerDown={startResize}
        onDoubleClick={() => {
          setWidth(PANEL_WIDTH_DEFAULT)
          writePanelWidth(PANEL_WIDTH_DEFAULT)
          flashWidthReadout()
        }}
        onKeyDown={resizeWithKeyboard}
      />
      {resizing || showWidth ? (
        <div className={styles.resizeReadout} aria-hidden="true">
          {width}px
        </div>
      ) : null}
      <header className={styles.head}>
        <div className={styles.topBar}>
          <div className={styles.topTitleGroup}>
            <span className={styles.topTitle}>{panelTitle}</span>
            {chat.agentMode ? (
              <span className={styles.topStatusChip}>{t('sessionStatusActive')}</span>
            ) : null}
          </div>
          <IconButton
            size="xs"
            tone="tertiary"
            icon={<IconX16 />}
            tooltip={t('panelClose')}
            data-testid="panel-close"
            onClick={closeSidePanel}
          />
        </div>
        <div className={styles.tabStrip}>
          <Tabs<PanelTab>
            items={tabs}
            value={activeTab}
            onChange={setTab}
            ariaLabel={t('panelOpen')}
            testIdPrefix="panel-tab"
          />
        </div>
      </header>
      <div className={styles.body}>
        {activeTab === 'character' ? (
          detail === null ? (
            <LoadStatus error={null} onRetry={() => undefined} />
          ) : (
            <SheetTab detail={detail} />
          )
        ) : null}
        {activeTab === 'status' ? (
          <StatusTab
            key={chat.chatId}
            character={chat.character}
            chatId={chat.chatId}
            refreshKey={chat.messages.length}
          />
        ) : null}
        {/* Each tab is one chat's: keyed by the chat, nothing of the previous chat's stays when the reader switches. */}
        {activeTab === 'notes' ? <NotesTab key={chat.chatId} notes={chat.notes} /> : null}
        {activeTab === 'bindings' ? (
          <BindingsTab key={chat.chatId} worlds={chat.worlds} preset={chat.preset} linkedWorld={detail?.world ?? null} />
        ) : null}
        {activeTab === 'dataBank' ? <DataBankTab key={chat.chatId} chat={chat} /> : null}
        {activeTab === 'prompts' ? <PromptsTab key={chat.chatId} replyCount={replyCount} /> : null}
        {activeTab === 'session' ? (
          <SessionTab
            key={chat.chatId}
            chat={chat}
            replyCount={replyCount}
            activeWorldsCount={activeWorldsCount}
            onNavigateTab={setTab}
          />
        ) : null}
        {activeTab === 'context' ? (
          <ContextTab key={chat.chatId} variables={chat.variables} memories={chat.memories} />
        ) : null}
      </div>
    </MotionAside>
  )
}
