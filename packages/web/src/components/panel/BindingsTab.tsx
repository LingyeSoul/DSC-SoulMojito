import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { patchSettings, setChatPreset, setChatWorlds, useChatStore } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { IconCheck16 } from '../base/icons-extra.js'
import { Tag } from '../base/Tag.js'
import { requestManagementPanel } from './managementPanelEvent.js'
import styles from './Panel.module.css'

interface BindingsTabProps {
  /** The chat as stored; its `worlds` and `preset` are what this tab changes. */
  readonly worlds: readonly string[]
  readonly preset: string
  /** `data.extensions.world` of the chat's card, when it links one. */
  readonly linkedWorld: string | null
}

/** Which world info files and which preset this chat uses, as opposed to the global defaults. */
export const BindingsTab = ({ worlds, preset, linkedWorld }: BindingsTabProps) => {
  const t = useTranslate()
  const library = useChatStore((state) => state.worlds)
  const presets = useChatStore((state) => state.presets)
  const settings = useChatStore((state) => state.settings)
  const defaultPreset = settings?.activePreset ?? ''
  const follow = settings?.worldFollowsCharacter ?? true
  const disabledAutoWorlds = settings?.disabledAutoWorlds ?? []
  const autoWorld = follow && linkedWorld !== null && linkedWorld.trim() !== '' ? linkedWorld.trim() : null
  const autoOn = autoWorld !== null && !disabledAutoWorlds.includes(autoWorld)
  const isOn = (name: string): boolean => worlds.includes(name) || (name === autoWorld && autoOn)
  const activeWorldsCount = library.filter((world) => isOn(world.name)).length

  const toggleWorld = (name: string): void => {
    if (name === autoWorld) {
      if (!autoOn) {
        void patchSettings({ disabledAutoWorlds: disabledAutoWorlds.filter((entry) => entry !== name) })
        return
      }
      // Turning the auto world off means three things: stop following it,
      // remove the old automatic/manual entry from activeWorlds (manual wins
      // over disabledAutoWorlds), and drop a per-chat pin when there is one.
      const nextDisabled = [...new Set([...disabledAutoWorlds, name])]
      const activeWorlds = settings?.activeWorlds ?? []
      void patchSettings({
        disabledAutoWorlds: nextDisabled,
        ...(activeWorlds.includes(name)
          ? { activeWorlds: activeWorlds.filter((entry) => entry !== name) }
          : {}),
      })
      if (worlds.includes(name)) {
        void setChatWorlds(worlds.filter((entry) => entry !== name))
      }
      return
    }
    const next = worlds.includes(name) ? worlds.filter((entry) => entry !== name) : [...worlds, name]
    void setChatWorlds(next)
  }

  const editable = presets.filter((entry) => entry.kind === 'chat-completion')

  return (
    <div className={styles.stack} data-testid="panel-bindings">
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardHeaderGroup}>
            <h2 className={styles.sectionTitle}>{t('bindingsWorldsTitle')}</h2>
            {activeWorldsCount > 0 ? (
              <span className={clsx(styles.countPill, styles.accentPill)}>
                {t('bindingsWorldsActive', { count: activeWorldsCount })}
              </span>
            ) : null}
          </div>
          <Button variant="outlined" size="s" data-testid="bindings-open-library" onClick={() => requestManagementPanel('worlds')}>
            {t('library')}
          </Button>
        </div>
        <p className={styles.empty}>{t('bindingsWorldsHint')}</p>
        {library.length === 0 ? (
          <p className={styles.empty}>{t('bindingsNoWorlds')}</p>
        ) : (
          <ul className={styles.choiceList} data-testid="binding-worlds">
            {library.map((world) => {
              const on = isOn(world.name)
              const auto = world.name === autoWorld
              return (
                <li key={world.name}>
                  <button
                    type="button"
                    className={clsx(styles.choiceRow, on && styles.choiceRowActive)}
                    data-testid={`binding-world-${world.name}`}
                    aria-pressed={on}
                    onClick={() => toggleWorld(world.name)}
                  >
                    <span className={styles.choiceLead}>
                      <span className={styles.choiceCheck} aria-hidden="true">
                        {on ? <IconCheck16 /> : null}
                      </span>
                      <span className={styles.choiceLabel}>{world.name}</span>
                    </span>
                    {auto ? <Tag tone="neutral" onRemove={null}>{t('bindingsWorldAuto')}</Tag> : null}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {autoWorld === null ? null : <p className={styles.empty}>{t('bindingsWorldAutoHint')}</p>}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>{t('bindingsPresetTitle')}</h2>
        <p className={styles.empty}>{t('bindingsPresetHint')}</p>
        <ul className={styles.choiceList} data-testid="binding-presets">
          <li>
            <button
              type="button"
              className={clsx(styles.choiceRow, preset === '' && styles.choiceRowActive)}
              data-testid="binding-preset-default"
              aria-pressed={preset === ''}
              onClick={() => void setChatPreset('')}
            >
              <span className={styles.choiceLead}>
                <span className={clsx(styles.choiceCheck, styles.choiceRadio)} aria-hidden="true">
                  {preset === '' ? <IconCheck16 /> : null}
                </span>
                <span className={styles.choiceLabel}>
                  {t('bindingsPresetFollow')}
                  {defaultPreset === '' ? '' : ` · ${defaultPreset}`}
                </span>
              </span>
            </button>
          </li>
          {editable.map((entry) => {
            const on = preset === entry.name
            return (
              <li key={entry.name}>
                <button
                  type="button"
                  className={clsx(styles.choiceRow, on && styles.choiceRowActive)}
                  data-testid={`binding-preset-${entry.name}`}
                  aria-pressed={on}
                  onClick={() => void setChatPreset(entry.name)}
                >
                  <span className={styles.choiceLead}>
                    <span className={clsx(styles.choiceCheck, styles.choiceRadio)} aria-hidden="true">
                      {on ? <IconCheck16 /> : null}
                    </span>
                    <span className={styles.choiceLabel}>{entry.name}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
