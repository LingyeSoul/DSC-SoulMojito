import { useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { startGroupChat, useChatStore } from '../../services/chat/store.js'
import { readGroup } from '../../services/library.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { Avatar } from '../base/Avatar.js'
import { Button } from '../base/Button.js'
import { IconWarningOutline16 } from '../base/icons.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Spinner } from '../base/Spinner.js'
import { requestManagementPanel } from '../panel/managementPanelEvent.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './StartScreen.module.css'

const GROUP_AVATAR = 96

/** The group's start screen: its enabled members and the one way to open a new group chat. */
export const GroupStartScreen = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const group = useChatStore((state) =>
    state.activeCharacter === null
      ? null
      : (state.groups.find((entry) => entry.name === state.activeCharacter) ?? null)
  )
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  // The summary only counts members; the names come from the definition. A change to those counts
  // is the sign that the library edited this group, so the definition is read again.
  const stored = useAsyncValue(
    () => readGroup(group?.name ?? ''),
    group === null
      ? null
      : `${group.name}\u0000${String(group.memberCount)}\u0000${String(group.enabledCount)}`
  )
  const active = useActiveProvider()
  const providerReady = active !== null && toAgentProvider(active) !== null
  const [starting, setStarting] = useState(false)

  if (group === null) {
    return null
  }

  const detail = stored.value
  const enabledMembers =
    detail === null
      ? []
      : detail.members.filter((member) => !detail.disabledMembers.includes(member))

  const begin = async (): Promise<void> => {
    if (starting || enabledMembers.length === 0) {
      return
    }
    setStarting(true)
    await startGroupChat(group.name)
    setStarting(false)
  }

  return (
    <section className={styles.screen} data-testid="group-start-screen">
      {isMobile ? <MobileHeader /> : null}
      <div className={`${styles.stage} ${styles.stageStart}`}>
        <header className={styles.hero}>
          <Avatar
            name={group.name}
            src={null}
            size={isMobile ? 72 : GROUP_AVATAR}
            hue={null}
            shape="rounded"
          />
          <h1 className={styles.name} data-testid="active-character">
            {group.name}
          </h1>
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
          <h2 className={styles.openingsTitle}>{t('groupStartMembers')}</h2>
          {detail === null ? (
            stored.error === null ? (
              <Spinner size={20} label={t('loading')} />
            ) : (
              <LoadStatus error={stored.error} onRetry={stored.reload} />
            )
          ) : enabledMembers.length === 0 ? (
            <p className={styles.description}>{t('groupStartNoMembers')}</p>
          ) : (
            <ul className={styles.members}>
              {enabledMembers.map((member) => (
                <li key={member} className={styles.member} data-testid="group-start-member">
                  <Avatar
                    name={member}
                    src={avatarUrls[member] ?? null}
                    size={28}
                    hue={null}
                    shape="rounded"
                  />
                  <span className={styles.memberName} data-testid="group-start-member-name">
                    {member}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles.openings}>
          <h2 className={styles.openingsTitle}>{t('groupStartTitle')}</h2>
          <p className={styles.description}>{t('groupStartBody')}</p>
          <Button
            variant="primary"
            size="l"
            disabled={starting || detail === null || enabledMembers.length === 0}
            data-testid="group-start-chat"
            onClick={() => void begin()}
          >
            {t('groupStartAction')}
          </Button>
        </div>
      </div>
    </section>
  )
}
