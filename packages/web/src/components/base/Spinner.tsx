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
    <svg
      className={styles.arc}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="8" cy="8" r="6.25" strokeOpacity={0.28} />
      <path d="M8 1.75A6.25 6.25 0 1114.25 8" />
    </svg>
    <span className={styles.label}>{label}</span>
  </span>
)
