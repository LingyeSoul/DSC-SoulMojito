import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { CharacterView, ChatView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { IconButton } from '../base/IconButton.js'
import { IconX16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Tabs } from '../base/Tabs.js'
import {
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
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
import styles from './Panel.module.css'

type PanelTab = 'character' | 'notes' | 'bindings' | 'dataBank' | 'prompts' | 'session' | 'context'

interface SidePanelProps {
  readonly chat: ChatView
  /** The character card once it is read; null keeps the character tab on its loading state. */
  readonly detail: CharacterView | null
}

/** The panel beside a chat: the character as stored, the chat's notes, its world and preset bindings, and its prompts. */
export const SidePanel = ({ chat, detail }: SidePanelProps) => {
  const t = useTranslate()
  const [tab, setTab] = useState<PanelTab>('character')
  const [width, setWidth] = useState(readPanelWidth)
  const widthRef = useRef(width)
  const replyCount = chat.messages.filter((message) => !message.isUser && !message.isSystem).length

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
    const move = (moveEvent: PointerEvent): void => {
      setWidth(clampPanelWidth(startWidth + (startX - moveEvent.clientX)))
    }
    const end = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      body.style.userSelect = previousUserSelect
      body.style.cursor = previousCursor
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
    const width = clampPanelWidth(next)
    setWidth(width)
    writePanelWidth(width)
  }

  return (
    <aside
      className={styles.panel}
      style={{ '--mo-panel-width': `${width}px` } as CSSProperties}
      aria-label={t('panelOpen')}
      data-testid="side-panel"
      data-width={String(width)}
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
        }}
        onKeyDown={resizeWithKeyboard}
      />
      <div className={styles.head}>
        <Tabs<PanelTab>
          items={[
            { value: 'character', label: t('panelTabCharacter') },
            { value: 'notes', label: t('panelTabNotes') },
            { value: 'bindings', label: t('panelTabBindings') },
            { value: 'dataBank', label: t('panelTabDataBank') },
            { value: 'prompts', label: t('panelTabPrompts') },
            { value: 'session', label: t('panelTabSession') },
            { value: 'context', label: t('panelTabContext') },
          ]}
          value={tab}
          onChange={setTab}
          ariaLabel={t('panelOpen')}
          testIdPrefix="panel-tab"
        />
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconX16 />}
          tooltip={t('panelClose')}
          data-testid="panel-close"
          onClick={closeSidePanel}
        />
      </div>
      <div className={styles.body}>
        {tab === 'character' ? (
          detail === null ? (
            <LoadStatus error={null} onRetry={() => undefined} />
          ) : (
            <SheetTab detail={detail} />
          )
        ) : null}
        {/* Each tab is one chat's: keyed by the chat, nothing of the previous chat's stays when the reader switches. */}
        {tab === 'notes' ? <NotesTab key={chat.chatId} notes={chat.notes} /> : null}
        {tab === 'bindings' ? (
          <BindingsTab key={chat.chatId} worlds={chat.worlds} preset={chat.preset} linkedWorld={detail?.world ?? null} />
        ) : null}
        {tab === 'dataBank' ? <DataBankTab key={chat.chatId} chat={chat} /> : null}
        {tab === 'prompts' ? <PromptsTab key={chat.chatId} replyCount={replyCount} /> : null}
        {tab === 'session' ? <SessionTab key={chat.chatId} agentMode={chat.agentMode} /> : null}
        {tab === 'context' ? (
          <ContextTab key={chat.chatId} variables={chat.variables} memories={chat.memories} />
        ) : null}
      </div>
    </aside>
  )
}
