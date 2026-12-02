/**
 * The management panel: one dialog over every management surface the shell
 * supports, including the JSR script trees and variables.
 *
 * Section components are loaded on demand, so opening the panel does not pull
 * every editor into one chunk.
 */
import { lazy, Suspense, useEffect } from 'react'
import type { ChatView } from '@dsc/contracts'
import { useTranslate } from '../../../i18n/index.js'
import { selectActiveChat, useChatStore } from '../../../services/chat/store.js'
import { SideNavDialog, type SideNavSection } from '../../base/SideNavDialog.js'
import { PanelSlot, useMountedSlot } from '../PanelSlot.js'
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
  IconWand16,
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
const ScriptsSection = lazy(async () => ({
  default: (await import('../../library/ScriptsSection.js')).ScriptsSection,
}))
const WorkbenchSection = lazy(async () => ({
  default: (await import('../../library/WorkbenchSection.js')).WorkbenchSection,
}))
const NovelsSection = lazy(async () => ({
  default: (await import('../../library/NovelsSection.js')).NovelsSection,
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

const baseSections: readonly SideNavSection<FullPanelSection>[] = [
  {
    value: 'overview',
    label: 'fullPanelOverview',
    icon: <IconSparkles16 />,
    group: 'fullPanelGroupWorkspace',
  },
  {
    value: 'characters',
    label: 'librarySectionCharacters',
    icon: <IconGrid16 />,
    group: 'fullPanelGroupWorkspace',
  },
  {
    value: 'chats',
    label: 'fullPanelChats',
    icon: <IconMessage16 />,
    group: 'fullPanelGroupWorkspace',
  },
  {
    value: 'groups',
    label: 'librarySectionGroups',
    icon: <IconUsers16 />,
    group: 'fullPanelGroupWorkspace',
  },
  {
    value: 'worlds',
    label: 'librarySectionWorlds',
    icon: <IconBook16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'presets',
    label: 'librarySectionPresets',
    icon: <IconSliders16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'personas',
    label: 'librarySectionPersonas',
    icon: <IconUser16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'quickReplies',
    label: 'librarySectionQuickReplies',
    icon: <IconMessage16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'regex',
    label: 'librarySectionRegex',
    icon: <IconBraces16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'dataBank',
    label: 'librarySectionDataBank',
    icon: <IconDatabase16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'scripts',
    label: 'fullPanelScripts',
    icon: <IconTerminal16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'scriptPlay',
    label: 'librarySectionScripts',
    icon: <IconBook16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'workbench',
    label: 'librarySectionWorkbench',
    icon: <IconWand16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'novels',
    label: 'librarySectionNovels',
    icon: <IconBook16 />,
    group: 'fullPanelGroupAssets',
  },
  {
    value: 'context',
    label: 'panelTabContext',
    icon: <IconPanelRight16 />,
    group: 'fullPanelGroupSession',
  },
  {
    value: 'notes',
    label: 'panelTabNotes',
    icon: <IconPencil16 />,
    group: 'fullPanelGroupSession',
  },
  {
    value: 'session',
    label: 'panelTabSession',
    icon: <IconSliders16 />,
    group: 'fullPanelGroupSession',
  },
  {
    value: 'prompts',
    label: 'panelTabPrompts',
    icon: <IconBraces16 />,
    group: 'fullPanelGroupSession',
  },
  {
    value: 'bindings',
    label: 'fullPanelBindings',
    icon: <IconBook16 />,
    group: 'fullPanelGroupSession',
  },
  {
    value: 'settingsGeneral',
    label: 'settingsSectionGeneral',
    icon: <IconSliders16 />,
    group: 'fullPanelGroupSettings',
  },
  {
    value: 'settingsModels',
    label: 'settingsSectionModels',
    icon: <IconServer16 />,
    group: 'fullPanelGroupSettings',
  },
  {
    value: 'settingsDefaults',
    label: 'settingsSectionDefaults',
    icon: <IconSliders16 />,
    group: 'fullPanelGroupSettings',
  },
  {
    value: 'settingsStorage',
    label: 'settingsSectionStorage',
    icon: <IconDatabase16 />,
    group: 'fullPanelGroupSettings',
  },
  {
    value: 'settingsPanel',
    label: 'settingsSectionPanel',
    icon: <IconPanelRight16 />,
    group: 'fullPanelGroupSettings',
  },
  {
    value: 'backup',
    label: 'librarySectionBackup',
    icon: <IconArchive16 />,
    group: 'fullPanelGroupSettings',
  },
  // About stays last: it is the version/license footer of the panel.
  {
    value: 'settingsAbout',
    label: 'settingsSectionAbout',
    icon: <IconInfo16 />,
    group: 'fullPanelGroupSettings',
  },
]

/** Feature aliases in both languages; the raw section id and label are always searchable too. */
const SECTION_KEYWORDS: Record<FullPanelSection, readonly string[]> = {
  overview: ['home', 'dashboard', '总览', '首页'],
  characters: ['card', 'role', '人物', '角色卡', 'tavern'],
  chats: ['chat', 'conversation', '会话', '聊天记录'],
  groups: ['group', '群聊', '多人'],
  worlds: ['world', 'lore', 'worldbook', '世界书', '设定'],
  presets: ['preset', 'prompt', '预设', '提示词'],
  personas: ['persona', 'user', '人设', '用户画像'],
  quickReplies: ['qr', 'quick reply', '快捷回复', '快速回复'],
  regex: ['regex', 'script', '正则', '替换'],
  dataBank: ['data', 'rag', 'retrieval', '数据银行', '资料库', '检索'],
  scripts: ['jsr', 'script', '脚本', '酒馆助手'],
  scriptPlay: ['play', 'novel', 'story', '剧本', '小说', '分段'],
  workbench: ['card', 'edit', 'diff', 'plan', '写卡', '改卡', '方案'],
  novels: ['novel', 'story', 'outline', '小说', '大纲', '正文'],
  context: ['variables', 'memory', 'mvu', '变量', '记忆', '回执'],
  notes: ['notes', 'summary', 'guide', '作者注释', '摘要', '指引'],
  session: ['agent', 'session', '会话', '托管'],
  prompts: ['prompt viewer', '提示词查看器', '实发请求'],
  bindings: ['binding', 'world', 'preset', '绑定'],
  settingsGeneral: ['settings', 'general', '配置', '通用'],
  settingsModels: ['model', 'provider', '模型', '服务'],
  settingsDefaults: ['defaults', '默认', '生成参数'],
  settingsStorage: ['storage', 'storage quota', '存储', '容量'],
  settingsPanel: ['extension', 'panel', '扩展', '插件'],
  backup: ['backup', 'zip', '备份', '导出'],
  settingsAbout: ['about', 'version', '关于', '版本'],
}

const sections: readonly SideNavSection<FullPanelSection>[] = baseSections.map((entry) => ({
  ...entry,
  keywords: SECTION_KEYWORDS[entry.value],
}))

const NO_CHAT = () => {
  const t = useTranslate()
  return (
    <EmptyState
      icon={<IconMessage16 />}
      title={t('fullPanelNoChatTitle')}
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
    case 'scriptPlay':
      return <ScriptsSection />
    case 'workbench':
      return <WorkbenchSection />
    case 'novels':
      return <NovelsSection />
    case 'settingsGeneral':
      return <GeneralSection />
    case 'settingsModels':
      return <ModelsSection />
    case 'settingsDefaults':
      return <DefaultsSection />
    case 'settingsStorage':
      return <StorageSection />
    case 'settingsPanel':
      return <PanelSlot name="settings.section" testId="panel-settings-section" />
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
  // The extension-panel section only exists when a bundle registers one.
  const panelMounted = useMountedSlot('settings.section')
  const visibleSections = panelMounted
    ? sections
    : sections.filter((entry) => entry.value !== 'settingsPanel')

  // A plugin can unmount while its section is open: land on general settings instead of a blank tab.
  useEffect(() => {
    if (!panelMounted && section === 'settingsPanel') {
      setFullPanelSection('settingsGeneral')
    }
  }, [panelMounted, section])

  if (!open) {
    return null
  }
  return (
    <div data-testid="full-panel">
      <SideNavDialog
        title={t('fullPanelTitle')}
        sections={visibleSections}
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
