import { useId, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronRight16 } from './icons-extra.js'
import focus from './focusRing.module.css'
import styles from './Collapsible.module.css'

export type CollapsibleProps = {
  /** Always visible; also the toggle's accessible name. */
  readonly summary: ReactNode
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly children: ReactNode
  readonly testId: string | null
}

/**
 * Disclosure: a summary button with aria-expanded and a panel that unfolds under it.
 * While closed the panel stays inert, so nothing inside it is focusable or announced.
 */
export const Collapsible = ({ summary, open, onOpenChange, children, testId }: CollapsibleProps) => {
  const panelId = useId()
  return (
    <div
      className={clsx(styles.wrap, open && styles.open)}
      data-testid={testId === null ? undefined : testId}
    >
      <button
        type="button"
        className={clsx(styles.trigger, focus.ring)}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onOpenChange(!open)}
      >
        <span className={styles.summary}>{summary}</span>
        <span className={styles.chevron} aria-hidden="true">
          <IconChevronRight16 />
        </span>
      </button>
      <div id={panelId} className={styles.panel}>
        <div className={styles.inner} inert={!open}>
          <div className={styles.content}>{children}</div>
        </div>
      </div>
    </div>
  )
}
