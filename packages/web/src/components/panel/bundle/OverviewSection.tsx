/** Full-panel overview: counts, the current owner and direct links into the sections. */
import { useTranslate } from '../../../i18n/index.js'
import type { ReactNode } from 'react'
import { useAsyncValue } from '../../../app/useAsyncValue.js'
import { useChatStore } from '../../../services/chat/store.js'
import { tavernRpc } from '../../../services/tavern/rpc.js'
import { Button } from '../../base/Button.js'
import {
  IconBook16,
  IconBraces16,
  IconGrid16,
  IconMessage16,
  IconSliders16,
  IconSparkles16,
  IconUser16,
} from '../../base/icons-extra.js'
import { IconDataOutline16 } from '../../base/icons.js'
import type { FullPanelSection } from './state.js'
import { countStoredScripts } from './jsr/tree.js'
import styles from './OverviewSection.module.css'

interface OverviewSectionProps {
  readonly onNavigate: (section: FullPanelSection) => void
}

export const OverviewSection = ({ onNavigate }: OverviewSectionProps) => {
  const t = useTranslate()
  const characters = useChatStore((state) => state.characters)
  const groups = useChatStore((state) => state.groups)
  const worlds = useChatStore((state) => state.worlds)
  const presets = useChatStore((state) => state.presets)
  const chatLists = useChatStore((state) => state.chatLists)
  const activeCharacter = useChatStore((state) => state.activeCharacter)
  const scripts = useAsyncValue(
    () => tavernRpc.call('script.globalTrees', null),
    'full-panel-overview-scripts'
  )
  const chats = Object.values(chatLists).reduce((total, list) => total + list.length, 0)
  const scriptCount = scripts.value === null ? 0 : countStoredScripts(scripts.value.scriptTrees)
  const owner =
    characters.find((character) => character.name === activeCharacter)?.nickname ??
    groups.find((group) => group.name === activeCharacter)?.name ??
    ''

  const stats = [
    {
      id: 'characters',
      label: t('fullPanelStatCharacters'),
      value: characters.length,
      icon: <IconUser16 />,
    },
    { id: 'chats', label: t('fullPanelStatChats'), value: chats, icon: <IconMessage16 /> },
    { id: 'worlds', label: t('fullPanelStatWorlds'), value: worlds.length, icon: <IconBook16 /> },
    {
      id: 'presets',
      label: t('fullPanelStatPresets'),
      value: presets.length,
      icon: <IconSliders16 />,
    },
    { id: 'scripts', label: t('fullPanelStatScripts'), value: scriptCount, icon: <IconBraces16 /> },
  ] as const

  const links: readonly {
    readonly section: FullPanelSection
    readonly label: string
    readonly icon: ReactNode
  }[] = [
    { section: 'characters', label: t('librarySectionCharacters'), icon: <IconGrid16 /> },
    { section: 'chats', label: t('fullPanelChats'), icon: <IconMessage16 /> },
    { section: 'scripts', label: t('fullPanelScripts'), icon: <IconBraces16 /> },
    { section: 'worlds', label: t('librarySectionWorlds'), icon: <IconBook16 /> },
    { section: 'dataBank', label: t('librarySectionDataBank'), icon: <IconDataOutline16 /> },
    { section: 'backup', label: t('librarySectionBackup'), icon: <IconSparkles16 /> },
  ]

  return (
    <div className={styles.body} data-testid="full-panel-overview">
      <section className={styles.hero}>
        <div>
          <h2 className={styles.heroTitle}>{t('fullPanelOverview')}</h2>
          <p className={styles.heroHint}>{t('fullPanelOverviewHint')}</p>
        </div>
        <div className={styles.owner}>
          <span className={styles.ownerLabel}>{t('fullPanelCurrentOwner')}</span>
          <strong className={styles.ownerName}>{owner === '' ? '—' : owner}</strong>
        </div>
      </section>
      <div className={styles.stats}>
        {stats.map((stat) => (
          <button
            key={stat.id}
            type="button"
            className={styles.stat}
            onClick={() => onNavigate(stat.id)}
          >
            <span className={styles.statIcon}>{stat.icon}</span>
            <span className={styles.statValue}>{stat.value}</span>
            <span className={styles.statLabel}>{stat.label}</span>
          </button>
        ))}
      </div>
      <section className={styles.links}>
        <h3 className={styles.linksTitle}>{t('fullPanelOverviewHint')}</h3>
        <div className={styles.linkGrid}>
          {links.map((link) => (
            <Button
              key={link.section}
              variant="outlined"
              size="s"
              onClick={() => onNavigate(link.section)}
            >
              {link.icon}
              {link.label}
            </Button>
          ))}
        </div>
      </section>
      {scripts.error === null ? null : (
        <p className={styles.error} role="alert">
          {t('jsrLoadFailed')}: {scripts.error}
        </p>
      )}
    </div>
  )
}
