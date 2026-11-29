import type { ReactNode } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { IconX16 } from './icons-extra.js'
import focus from './focusRing.module.css'
import styles from './Tag.module.css'

export type TagProps = {
  readonly children: ReactNode
  readonly tone: 'neutral' | 'mint' | 'lime' | 'rum' | 'danger'
  /** Renders a remove button; null makes the tag read-only. */
  readonly onRemove: (() => void) | null
}

/** Small labelled chip. Lime is the highlight tone: keep it for "you are here" markers only. */
export const Tag = ({ children, tone, onRemove }: TagProps) => {
  const t = useTranslate()
  return (
    <span className={clsx(styles.tag, styles[tone])}>
      <span className={styles.label}>{children}</span>
      {onRemove === null ? null : (
        <button
          type="button"
          className={clsx(styles.remove, focus.ring)}
          aria-label={t('remove')}
          onClick={onRemove}
        >
          <IconX16 />
        </button>
      )}
    </span>
  )
}
