import { IconLoadingSized } from './icons.js'
import styles from './Spinner.module.css'

export type SpinnerProps = {
  /** Edge length in pixels. */
  readonly size: number
  /** Announced by assistive technology; not shown. */
  readonly label: string
}

/** Busy indicator. The arc spins unless the user asked for reduced motion. */
export const Spinner = ({ size, label }: SpinnerProps) => (
  <span className={styles.spinner} role="status" style={{ width: size, height: size }}>
    <IconLoadingSized className={styles.arc} size={size} />
    <span className={styles.label}>{label}</span>
  </span>
)
