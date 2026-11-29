import styles from './ProgressBar.module.css'

export type ProgressBarProps = {
  /** Progress from 0 (empty) to 1 (full). Out-of-range and non-finite values clamp in place. */
  readonly value: number
  /** What is being measured, announced to assistive technology. */
  readonly label: string
}

const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0

/** Horizontal progress bar. Six pixels tall, mint fill, no label of its own. */
export const ProgressBar = ({ value, label }: ProgressBarProps) => {
  const ratio = clamp01(value)
  const percent = Math.round(ratio * 100)
  return (
    <div
      className={styles.track}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}%`}
    >
      <span className={styles.fill} style={{ transform: `scaleX(${ratio})` }} />
    </div>
  )
}
