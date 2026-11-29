import { useId, type CSSProperties, type ChangeEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { Field } from './Field.js'
import { hasContent, useFieldAria } from './fieldContext.js'
import focus from './focusRing.module.css'
import styles from './TextArea.module.css'

export type TextAreaProps = {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly label: ReactNode
  readonly ariaLabel?: string
  readonly hint: ReactNode
  readonly error: ReactNode
  readonly placeholder: string
  /** Intrinsic row count reported to assistive technology. */
  readonly rows: number
  /** The box never gets shorter than this many rows. */
  readonly minRows: number
  /** Past this many rows the box stops growing and scrolls; null means unbounded. */
  readonly maxRows: number | null
  readonly monospace: boolean
  readonly disabled: boolean
  readonly testId: string | null
  readonly spellCheck: boolean
}

type CustomProperties = CSSProperties & Record<`--${string}`, string>

const styleVars = (minRows: number, maxRows: number | null): CustomProperties =>
  ({
    '--min-rows': String(minRows),
    '--max-height':
      maxRows === null ? 'none' : `calc(var(--line) * ${maxRows} + 2 * var(--pad-y) + 2px)`,
  }) as CustomProperties

type AreaProps = {
  readonly props: TextAreaProps
  readonly id: string
}

const Area = ({ props, id }: AreaProps) => {
  const aria = useFieldAria()
  return (
    <textarea
      id={id}
      data-testid={props.testId === null ? undefined : props.testId}
      className={clsx(styles.textarea, focus.ring)}
      rows={props.rows}
      value={props.value}
      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => props.onChange(event.currentTarget.value)}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      disabled={props.disabled}
      spellCheck={props.spellCheck}
      {...aria}
    />
  )
}

/**
 * Multi-line input that grows with its content up to `maxRows`, then scrolls. It is sized by
 * an invisible mirror that carries the same text and metrics. `testId` lands on the textarea.
 */
export const TextArea = (props: TextAreaProps) => {
  const areaId = useId()
  return (
    <Field
      label={props.label}
      hint={props.hint}
      error={props.error}
      htmlFor={areaId}
      testId={null}
    >
      <div
        className={clsx(styles.wrap, props.monospace && styles.monospace, hasContent(props.error) && styles.invalid)}
        style={styleVars(props.minRows, props.maxRows)}
      >
        <Area props={props} id={areaId} />
        <div className={styles.mirror} aria-hidden="true">{`${props.value}\n`}</div>
      </div>
    </Field>
  )
}
