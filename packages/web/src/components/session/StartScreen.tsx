import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { startChat, useChatStore } from '../../services/chat/store.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { excerpt } from '../../utils/excerpt.js'
import { Avatar } from '../base/Avatar.js'
import { Button } from '../base/Button.js'
import { Spinner } from '../base/Spinner.js'
import { Tag } from '../base/Tag.js'
import { IconWarningOutline16 } from '../base/icons.js'
import { IconChevronRight16 } from '../base/icons-extra.js'
import { useCharacterDetail } from '../characters/useCharacterDetail.js'
import { requestManagementPanel } from '../panel/managementPanelEvent.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './StartScreen.module.css'

const DESCRIPTION_LENGTH = 240
const GREETING_LENGTH = 220
const HERO_AVATAR = 120
const HERO_AVATAR_MOBILE = 88

interface Opening {
  readonly index: number
  readonly text: string
}

/** The character's start screen: who they are, and the opening lines a new chat can begin with. */
export const StartScreen = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const character = useChatStore((state) =>
    state.activeCharacter === null
      ? null
      : (state.characters.find((entry) => entry.name === state.activeCharacter) ?? null)
  )
  const avatarUrl = useChatStore((state) =>
    state.activeCharacter === null ? null : (state.avatarUrls[state.activeCharacter] ?? null)
  )
  const detail = useCharacterDetail(character === null ? null : character.name)
  const active = useActiveProvider()
  const providerReady = active !== null && toAgentProvider(active) !== null
  const [starting, setStarting] = useState<number | null>(null)

  const openings = useMemo<readonly Opening[]>(() => {
    if (detail === null) {
      return []
    }
    return [detail.card.firstMes, ...detail.card.alternateGreetings]
      .map((text, index) => ({ index, text }))
      .filter((opening) => opening.text.trim() !== '')
  }, [detail])

  if (character === null) {
    return null
  }

  const begin = async (index: number): Promise<void> => {
    if (starting !== null) {
      return
    }
    setStarting(index)
    await startChat(index)
    setStarting(null)
  }

  const description = detail === null ? '' : excerpt(detail.card.description, DESCRIPTION_LENGTH)

  return (
    <section className={styles.screen} data-testid="start-screen">
      {isMobile ? <MobileHeader /> : null}
      <div className={clsx(styles.stage, styles.stageStart)}>
        <header className={styles.hero}>
          <Avatar
            name={character.nickname}
            src={avatarUrl}
            size={isMobile ? HERO_AVATAR_MOBILE : HERO_AVATAR}
            hue={null}
            shape="rounded"
          />
          <h1 className={styles.name} data-testid="active-character">
            {character.nickname}
          </h1>
          {character.tags.length > 0 ? (
            <ul className={styles.tags}>
              {character.tags.map((tag) => (
                <li key={tag}>
                  <Tag tone="neutral" onRemove={null}>
                    {tag}
                  </Tag>
                </li>
              ))}
            </ul>
          ) : null}
          {description === '' ? null : <p className={styles.description}>{description}</p>}
        </header>

        {providerReady ? null : (
          <aside className={styles.notice} role="status">
            <span className={styles.noticeIcon} aria-hidden="true">
              <IconWarningOutline16 />
            </span>
            <div className={styles.noticeText}>
              <strong className={styles.noticeTitle}>{t('noProviderTitle')}</strong>
              <p className={styles.noticeBody}>{t('noProviderBody')}</p>
            </div>
            <Button
              variant="outlined"
              size="m"
              className={styles.noticeAction}
              data-testid="open-settings-cta"
              onClick={() => requestManagementPanel('settingsModels')}
            >
              {t('openModelSettings')}
            </Button>
          </aside>
        )}

        <div className={styles.openings}>
          <h2 className={styles.openingsTitle}>
            {detail !== null && openings.length > 1 ? t('startTitle') : t('startChat')}
          </h2>
          {detail === null ? (
            <Spinner size={20} label={t('loading')} />
          ) : openings.length === 0 ? (
            <Button
              variant="primary"
              size="l"
              disabled={starting !== null}
              data-testid="greeting-0"
              onClick={() => void begin(0)}
            >
              {t('startChat')}
            </Button>
          ) : (
            <ol className={styles.greetings}>
              {openings.map((opening) => (
                <li key={opening.index}>
                  <button
                    type="button"
                    className={clsx(
                      styles.greeting,
                      starting === opening.index && styles.greetingBusy
                    )}
                    disabled={starting !== null}
                    data-testid={`greeting-${String(opening.index)}`}
                    onClick={() => void begin(opening.index)}
                  >
                    <span className={styles.greetingText}>
                      {excerpt(opening.text, GREETING_LENGTH)}
                    </span>
                    <IconChevronRight16 />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  )
}
