import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo } from 'react'
import { IconEditOutline16 } from '../base/icons.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { UserMessage as UserMessageType } from '../../services/chat/types.js'
import { CopyButton } from './CopyButton.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import styles from './UserMessage.module.css'

export const UserMessage = memo(function UserMessage({
  message,
  isFirst,
  isLast,
  busy,
  versions,
  onSelectVersion,
}: {
  message: UserMessageType
  isFirst: boolean
  isLast: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  return (
    <div className={clsx(styles.container, isFirst && styles.isFirst)}>
      {message.content ? <div className={styles.bubble}>{message.content}</div> : null}
      <div className={styles.bottom}>
        <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
          {message.content ? <CopyButton text={message.content} /> : null}
          <span
            className={styles.unsupported}
            title={t('tavernEditMessageUnsupported')}
            aria-label={t('tavernEditMessageUnsupported')}
            role="img"
          >
            <IconEditOutline16 />
          </span>
        </div>
        <BranchSwitcher
          versions={versions}
          disabled={busy}
          onSelect={(messageId, anchorTop) => {
            stopReadAloud()
            onSelectVersion(messageId, anchorTop)
          }}
        />
      </div>
    </div>
  )
})