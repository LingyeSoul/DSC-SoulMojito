/**
 * The management panel: one dialog over every management surface the shell
 * supports, including the JSR script trees and variables.
 *
 * Section components are loaded on demand, exactly like the library dialog, so
 * opening the panel does not pull every editor into one chunk.
 */
import { lazy, Suspense } from 'react'
import type { ChatView } from '@dsc/contracts'
import { useTranslate } from '../../../i18n/index.js'
import { selectActiveChat, useChatStore } from '../../../services/chat/store.js'
import { SideNavDialog, type SideNavSection } from '../../base/SideNavDialog.js'
import { EmptyState } from '../../base/EmptyState.js'
import { Spinner } from '../../base/Spinner.js'
import {
  IconArchive16,
  IconBook16,
  IconBraces16,
  IconDatabase16,
  IconGrid16,
  IconInfo16,
  IconMessage16,
  IconPanelRight16,
  IconPencil16,
  IconSliders16,
  IconSparkles16,
  IconServer16,
  IconTerminal16,
  IconUser16,
  IconUsers16,
} from '../../base/icons-extra.js'
import {
  closeFullPanel,
  setFullPanelSection,
  useFullPanel,
  type FullPanelSection,
} from './state.js'
import { OverviewSection } from './OverviewSection.js'
import { ChatsSection } from './ChatsSection.js'
import { JsrSection } from './jsr/JsrSection.js'

const CharactersSection = lazy(async () => ({
  default: (await import('../../library/CharactersSection.js')).CharactersSection,
}))
const GroupsSection = lazy(async () => ({
  default: (await import('../../library/GroupsSection.js')).GroupsSection,
}))
const WorldsSection = lazy(async () => ({
  default: (await import('../../library/WorldsSection.js')).WorldsSection,
}))
const PresetsSection = lazy(async () => ({
  default: (await import('../../library/PresetsSection.js')).PresetsSection,
}))
const PersonasSection = lazy(async () => ({
  default: (await import('../../library/PersonasSection.js')).PersonasSection,
}))
const QuickRepliesSection = lazy(async () => ({
  default: (await import('../../library/QuickRepliesSection.js')).QuickRepliesSection,
}))
const RegexSection = lazy(async () => ({
  default: (await import('../../library/RegexSection.js')).RegexSection,
}))
const DataBankSection = lazy(async () => ({
  default: (await import('../../library/DataBankSection.js')).DataBankSection,
}))
const BackupSection = lazy(async () => ({
  default: (await import('../../library/BackupSection.js')).BackupSection,
}))
const ContextTab = lazy(async () => ({
  default: (await import('../ContextTab.js')).ContextTab,
}))
const NotesTab = lazy(async () => ({
  default: (await import('../NotesTab.js')).NotesTab,
}))
const SessionTab = lazy(async () => ({
  default: (await import('../SessionTab.js')).SessionTab,
}))
const PromptsTab = lazy(async () => ({
  default: (await import('../PromptsTab.js')).PromptsTab,
}))
const BindingsTab = lazy(async () => ({
  default: (await import('../BindingsTab.js')).BindingsTab,
}))
const GeneralSection = lazy(async () => ({
  default: (await import('../../settings/GeneralSection.js')).GeneralSection,
}))
const ModelsSection = lazy(async () => ({
  default: (await import('../../settings/ModelsSection.js')).ModelsSection,
}))
const DefaultsSection = lazy(async () => ({
  default: (await import('../../settings/DefaultsSection.js')).DefaultsSection,
}))
const StorageSection = lazy(async () => ({
  default: (await import('../../settings/StorageSection.js')).StorageSection,
}))
const AboutSection = lazy(async () => ({
  default: (await import('../../settings/AboutSection.js')).AboutSection,
}))

const sections: readonly SideNavSection<FullPanelSection>[] = [
  { value: 'overview', label: 'fullPanelOverview', icon: <IconSparkles16 /> },
  { value: 'characters', label: 'librarySectionCharacters', icon: <IconGrid16 /> },
  { value: 'chats', label: 'fullPanelChats', icon: <IconMessage16 /> },
  { value: 'groups', label: 'librarySectionGroups', icon: <IconUsers16 /> },
  { value: 'worlds', label: 'librarySectionWorlds', icon: <IconBook16 /> },
  { value: 'presets', label: 'librarySectionPresets', icon: <IconSliders16 /> },
  { value: 'personas', label: 'librarySectionPersonas', icon: <IconUser16 /> },
  { value: 'quickReplies', label: 'librarySectionQuickReplies', icon: <IconMessage16 /> },
  { value: 'regex', label: 'librarySectionRegex', icon: <IconBraces16 /> },
  { value: 'dataBank', label: 'librarySectionDataBank', icon: <IconDatabase16 /> },
  { value: 'scripts', label: 'fullPanelScripts', icon: <IconTerminal16 /> },
  { value: 'context', label: 'panelTabContext', icon: <IconPanelRight16 /> },
  { value: 'notes', label: 'panelTabNotes', icon: <IconPencil16 /> },
  { value: 'session', label: 'panelTabSession', icon: <IconSliders16 /> },
  { value: 'prompts', label: 'panelTabPrompts', icon: <IconBraces16 /> },
  { value: 'bindings', label: 'fullPanelBindings', icon: <IconBook16 /> },
  { value: 'settingsGeneral', label: 'settingsSectionGeneral', icon: <IconSliders16 /> },
  { value: 'settingsModels', label: 'settingsSectionModels', icon: <IconServer16 /> },
  { value: 'settingsDefaults', label: 'settingsSectionDefaults', icon: <IconSliders16 /> },
  { value: 'settingsStorage', label: 'settingsSectionStorage', icon: <IconDatabase16 /> },
  { value: 'backup', label: 'librarySectionBackup', icon: <IconArchive16 /> },
  // About stays last: it is the version/license footer of the panel.
  { value: 'settingsAbout', label: 'settingsSectionAbout', icon: <IconInfo16 /> },
]

const NO_CHAT = () => {
  const t = useTranslate()
  return (
    <EmptyState
      icon={<IconMessage16 />}
      title={t('fullPanelTitle')}
      description={t('fullPanelNoChat')}
      actions={null}
    />
  )
}

const replyCountOf = (chat: ChatView): number =>
  chat.messages.filter((message) => !message.isUser && !message.isSystem).length

const SectionBody = ({ section }: { readonly section: FullPanelSection }) => {
  const t = useTranslate()
  const chat = useChatStore(selectActiveChat)
  const character = useChatStore((state) => state.activeCharacter)
  const detail = useChatStore((state) =>
    character === null ? null : (state.characterDetails[character] ?? null)
  )

  switch (section) {
    case 'overview':
      return <OverviewSection onNavigate={setFullPanelSection} />
    case 'characters':
      return <CharactersSection />
    case 'chats':
      return <ChatsSection />
    case 'groups':
      return <GroupsSection />
    case 'worlds':
      return <WorldsSection />
    case 'presets':
      return <PresetsSection />
    case 'personas':
      return <PersonasSection />
    case 'quickReplies':
      return <QuickRepliesSection />
    case 'regex':
      return <RegexSection />
    case 'dataBank':
      return <DataBankSection />
    case 'scripts':
      return <JsrSection />
    case 'settingsGeneral':
      return <GeneralSection />
    case 'settingsModels':
      return <ModelsSection />
    case 'settingsDefaults':
      return <DefaultsSection />
    case 'settingsStorage':
      return <StorageSection />
    case 'settingsAbout':
      return <AboutSection />
    case 'backup':
      return <BackupSection />
    case 'context':
      return chat === undefined ? (
        <NO_CHAT />
      ) : (
        <ContextTab variables={chat.variables} memories={chat.memories} />
      )
    case 'notes':
      return chat === undefined ? <NO_CHAT /> : <NotesTab notes={chat.notes} />
    case 'session':
      return chat === undefined ? (
        <NO_CHAT />
      ) : (
        <SessionTab
          chat={chat}
          replyCount={replyCountOf(chat)}
          activeWorldsCount={chat.worlds.length}
          onNavigateTab={(tab) => {
            if (tab === 'notes' || tab === 'context' || tab === 'prompts' || tab === 'dataBank') {
              setFullPanelSection(tab)
            } else {
              setFullPanelSection('overview')
            }
          }}
        />
      )
    case 'prompts':
      return chat === undefined ? <NO_CHAT /> : <PromptsTab replyCount={replyCountOf(chat)} />
    case 'bindings':
      return chat === undefined ? (
        <NO_CHAT />
      ) : (
        <BindingsTab
          worlds={chat.worlds}
          preset={chat.preset}
          linkedWorld={detail?.world ?? null}
        />
      )
    default:
      return <p>{t('fullPanelNoChat')}</p>
  }
}

/** The overlay slot component: nothing while closed, one dialog while open. */
export const FullPanel = () => {
  const t = useTranslate()
  const open = useFullPanel((state) => state.open)
  const section = useFullPanel((state) => state.section)
  if (!open) {
    return null
  }
  return (
    <div data-testid="full-panel">
      <SideNavDialog
        title={t('fullPanelTitle')}
        sections={sections}
        section={section}
        onSectionChange={setFullPanelSection}
        onClose={closeFullPanel}
        testIdPrefix="full-panel-tab"
        size="large"
      >
        <Suspense fallback={<Spinner size={20} label={t('loading')} />}>
          <SectionBody section={section} />
        </Suspense>
      </SideNavDialog>
    </div>
  )
}
