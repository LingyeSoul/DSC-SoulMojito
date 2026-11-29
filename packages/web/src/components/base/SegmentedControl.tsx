import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { span as MotionSpan } from 'motion/react-m'
import { spring } from '@animate-ui/react/utils/motion'
import { ALL_ARROW_KEYS, rovingIndex } from './roving.js'
import focus from './focusRing.module.css'
import styles from './SegmentedControl.module.css'

export type SegmentOption<T extends string> = {
  readonly value: T
  readonly label: ReactNode
}

export type SegmentedControlProps<T extends string> = {
  readonly options: ReadonlyArray<SegmentOption<T>>
  readonly value: T
  readonly onChange: (value: T) => void
  readonly ariaLabel: string
  readonly size: 's' | 'm'
  readonly disabled: boolean
  /** Fill the row with an equal-width wrapping grid; default inline sizing stays for narrow groups. */
  readonly fill: boolean
}

/**
 * Mutually exclusive choices shown side by side, as a radio group. One tab stop: arrow keys
 * move the selection together with the focus.
 */
export const SegmentedControl = <T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size,
  disabled,
  fill,
}: SegmentedControlProps<T>) => {
  const groupRef = useRef<HTMLDivElement>(null)
  const highlightId = useId()
  const hasSelection = options.some((option) => option.value === value)

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = rovingIndex(event.key, index, options.length, ALL_ARROW_KEYS)
    if (target < 0) {
      return
    }
    event.preventDefault()
    const option = options[target]
    if (option === undefined) {
      return
    }
    onChange(option.value)
    groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[target]?.focus()
  }

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label={ariaLabel}
      className={clsx(styles.group, styles[size], fill && styles.fill)}
    >
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (!hasSelection && index === 0) ? 0 : -1}
            disabled={disabled}
            className={clsx(styles.option, selected && styles.selected, focus.ring)}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {selected ? (
              <MotionSpan
                layoutId={highlightId}
                className={styles.highlight}
                transition={spring.selection}
                aria-hidden="true"
              />
            ) : null}
            <span className={styles.label}>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
