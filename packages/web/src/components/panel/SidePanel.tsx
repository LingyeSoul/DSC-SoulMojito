import { useState } from 'react'
import type { CharacterView, ChatView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { IconButton } from '../base/IconButton.js'
import { IconX16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Tabs } from '../base/Tabs.js'
import { closeSidePanel } from './panelState.js'
import { BindingsTab } from './BindingsTab.js'
import { NotesTab } from './NotesTab.js'
import { PromptsTab } from './PromptsTab.js'
import { SheetTab } from './SheetTab.js'
import styles from './Panel.module.css'

type PanelTab = 'character' | 'notes' | 'bindings' | 'prompts'

interface SidePanelProps {
  readonly chat: ChatView
  /** The character card once it is read; null keeps the character tab on its loading state. */
  readonly detail: CharacterView | null
}

/** The panel beside a chat: the character as stored, the chat's notes, its world and preset bindings, and its prompts. */
export const SidePanel = ({ chat, detail }: SidePanelProps) => {
  const t = useTranslate()
  const [tab, setTab] = useState<PanelTab>('character')
  const replyCount = chat.messages.filter((message) => !message.isUser && !message.isSystem).length

  return (
    <aside className={styles.panel} aria-label={t('panelOpen')} data-testid="side-panel">
      <div className={styles.head}>
        <Tabs<PanelTab>
          items={[
            { value: 'character', label: t('panelTabCharacter') },
            { value: 'notes', label: t('panelTabNotes') },
            { value: 'bindings', label: t('panelTabBindings') },
            { value: 'prompts', label: t('panelTabPrompts') },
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
        {tab === 'bindings' ? <BindingsTab key={chat.chatId} worlds={chat.worlds} preset={chat.preset} /> : null}
        {tab === 'prompts' ? <PromptsTab key={chat.chatId} replyCount={replyCount} /> : null}
      </div>
    </aside>
  )
}
