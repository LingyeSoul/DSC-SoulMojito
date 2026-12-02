import clsx from 'clsx'
import type { CSSProperties } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { selectGroup, useChatStore } from '../../services/chat/store.js'
import { hueOfName } from '../base/avatarHue.js'
import { IconButton } from '../base/IconButton.js'
import { IconPlus16, IconUsers16 } from '../base/icons-extra.js'
import { requestManagementPanel } from '../panel/managementPanelEvent.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './GroupList.module.css'

/** The groups of the workspace; picking one switches the chat list below it. */
export const GroupList = () => {
  const t = useTranslate()
  const groups = useChatStore((state) => state.groups)
  const activeCharacter = useChatStore((state) => state.activeCharacter)

  // Nothing to manage yet: the library still creates groups, so the bare section would only add noise.
  if (groups.length === 0) {
    return null
  }

  return (
    <section className={styles.section} aria-label={t('groups')} data-testid="group-list">
      <div className={styles.header}>
        <span>{t('groups')}</span>
        <span className={styles.count}>{String(groups.length)}</span>
        <span className={styles.spacer} />
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconPlus16 />}
          tooltip={t('newGroup')}
          data-testid="group-new"
          onClick={() => {
            requestManagementPanel('groups')
            closeMobileSider()
          }}
        />
      </div>
      <div className={styles.list} role="list">
        {groups.map((group) => {
          const active = group.name === activeCharacter
          const hue = hueOfName(group.name)
          return (
            <div
              key={group.name}
              role="listitem"
              className={clsx(styles.row, active && styles.rowActive)}
            >
              <button
                type="button"
                className={styles.main}
                data-testid="group-item"
                aria-current={active ? 'true' : undefined}
                onClick={() => {
                  selectGroup(group.name)
                  closeMobileSider()
                }}
              >
                <span
                  className={styles.groupAvatar}
                  aria-hidden="true"
                  style={{ '--avatar-hue': hue } as CSSProperties}
                >
                  <IconUsers16 />
                </span>
                <span className={styles.text}>
                  <span className={styles.name}>{group.name}</span>
                  <span className={styles.meta}>
                    {t('groupMemberCount', { count: group.memberCount })} ·{' '}
                    {t('groupEnabledCount', { count: group.enabledCount })}
                  </span>
                </span>
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}