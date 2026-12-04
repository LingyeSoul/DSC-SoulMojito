import clsx from 'clsx'
import type { CSSProperties, KeyboardEvent } from 'react'
import styles from './AutoGrowTextArea.module.css'

interface AutoGrowProps {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly placeholder: string
  readonly ariaLabel: string
  readonly minRows: number
  readonly maxRows: number
  readonly disabled: boolean
  readonly testId: string
  readonly onKeyDown: ((event: KeyboardEvent<HTMLTextAreaElement>) => void) | null
  readonly autoFocus: boolean
}

/**
 * A textarea that grows with its text up to `maxRows` and scrolls beyond that.
 * A hidden mirror holds the text so the box sizes itself without measuring.
 */
export const AutoGrowTextArea = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
  minRows,
  maxRows,
  disabled,
  testId,
  onKeyDown,
  autoFocus,
}: AutoGrowProps) => (
  <div
    className={clsx(styles.wrapper, disabled && styles.disabled)}
    style={
      {
        '--draft-rows-min': String(minRows),
        '--draft-rows-max': String(maxRows),
      } as CSSProperties
    }
  >
    <div className={styles.mirror} aria-hidden>
      {value === '' ? placeholder : `${value}\n`}
    </div>
    <textarea
      className={styles.textarea}
      data-testid={testId}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      disabled={disabled}
      autoFocus={autoFocus}
      rows={minRows}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown === null ? undefined : onKeyDown}
    />
  </div>
)
