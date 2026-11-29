import type { ReactNode } from 'react'
import styles from './EmptyState.module.css'

export type EmptyStateProps = {
  readonly icon: ReactNode
  readonly title: ReactNode
  readonly description: ReactNode
  /** Action buttons; pass null when there is nothing to do. */
  readonly actions: ReactNode
}

/** Placeholder for a surface that has no content yet: what it is, why, and what to do. */
export const EmptyState = ({ icon, title, description, actions }: EmptyStateProps) => (
  <div className={styles.empty}>
    <div className={styles.icon} aria-hidden="true">
      {icon}
    </div>
    <div className={styles.title}>{title}</div>
    <div className={styles.description}>{description}</div>
    {actions === null ? null : <div className={styles.actions}>{actions}</div>}
  </div>
)
