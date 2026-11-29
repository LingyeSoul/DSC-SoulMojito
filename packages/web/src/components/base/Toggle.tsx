import { useId, type ReactNode } from 'react'
import clsx from 'clsx'
import { span as MotionSpan } from 'motion/react-m'
import { spring } from '@animate-ui/react/utils/motion'
import { hasContent } from './fieldContext.js'
import focus from './focusRing.module.css'
import styles from './Toggle.module.css'

export type ToggleProps = {
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
  readonly label: ReactNode
  /** Second line under the label; pass null to omit it. */
  readonly description: ReactNode
  readonly disabled: boolean
  readonly testId: string | null
}

/**
 * On/off switch: a <button role="switch"> with a clickable label. The label names the switch
 * and the description is announced with it.
 */
export const Toggle = (props: ToggleProps) => {
  const switchId = useId()
  const labelId = useId()
  const descriptionId = useId()
  const hasDescription = hasContent(props.description)
  return (
    <div
      className={clsx(styles.row, props.checked && styles.checked, props.disabled && styles.disabled)}
      data-testid={props.testId === null ? undefined : props.testId}
    >
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={props.checked}
        aria-labelledby={labelId}
        aria-describedby={hasDescription ? descriptionId : undefined}
        disabled={props.disabled}
        className={clsx(styles.switch, focus.ring)}
        onClick={() => props.onChange(!props.checked)}
      >
        <span className={styles.track} aria-hidden="true">
          <MotionSpan
            className={styles.thumb}
            initial={false}
            animate={{ x: props.checked ? 16 : 0 }}
            transition={spring.thumb}
          />
        </span>
      </button>
      <label className={styles.text} htmlFor={switchId}>
        <span id={labelId} className={styles.label}>
          {props.label}
        </span>
        {hasDescription ? (
          <span id={descriptionId} className={styles.description}>
            {props.description}
          </span>
        ) : null}
      </label>
    </div>
  )
}
