import { useId, type ChangeEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { Field } from './Field.js'
import { hasContent, useFieldAria } from './fieldContext.js'
import control from './control.module.css'
import focus from './focusRing.module.css'
import styles from './TextField.module.css'

export type NumberFieldProps = {
  /** Current value; null is an empty field. */
  readonly value: number | null
  readonly onChange: (value: number | null) => void
  readonly label: ReactNode
  readonly hint: ReactNode
  readonly error: ReactNode
  readonly min: number | null
  readonly max: number | null
  readonly step: number
  readonly disabled: boolean
  readonly testId: string | null
}

type InputProps = {
  readonly props: NumberFieldProps
  readonly id: string
  readonly invalid: boolean
}

const Input = ({ props, id, invalid }: InputProps) => {
  const aria = useFieldAria()
  const onInput = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.currentTarget.valueAsNumber
    props.onChange(Number.isNaN(next) ? null : next)
  }
  return (
    <input
      id={id}
      data-testid={props.testId === null ? undefined : props.testId}
      className={clsx(control.control, invalid && control.invalid, focus.ring, styles.input)}
      type="number"
      inputMode="decimal"
      value={props.value === null ? '' : props.value}
      onChange={onInput}
      min={props.min === null ? undefined : props.min}
      max={props.max === null ? undefined : props.max}
      step={props.step}
      disabled={props.disabled}
      {...aria}
    />
  )
}

/**
 * Single-line numeric input. Values are reported as typed; min and max only steer the
 * browser's stepper, so a caller validates its range and passes `error` when it is violated.
 * `testId` lands on the <input>.
 */
export const NumberField = (props: NumberFieldProps) => {
  const inputId = useId()
  const invalid = hasContent(props.error)
  return (
    <Field
      label={props.label}
      hint={props.hint}
      error={props.error}
      htmlFor={inputId}
      testId={null}
    >
      <Input props={props} id={inputId} invalid={invalid} />
    </Field>
  )
}
