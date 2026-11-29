import { useId, type ChangeEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { Field } from './Field.js'
import { hasContent, useFieldAria } from './fieldContext.js'
import control from './control.module.css'
import focus from './focusRing.module.css'
import styles from './TextField.module.css'

export type TextFieldProps = {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly label: ReactNode
  readonly ariaLabel?: string
  readonly hint: ReactNode
  readonly error: ReactNode
  readonly placeholder: string
  readonly type: 'text' | 'url' | 'password'
  readonly name: string
  readonly autoComplete: string
  readonly disabled: boolean
  readonly testId: string | null
  readonly maxLength: number | null
}

type InputProps = {
  readonly props: TextFieldProps
  readonly id: string
  readonly invalid: boolean
}

const Input = ({ props, id, invalid }: InputProps) => {
  const aria = useFieldAria()
  return (
    <input
      id={id}
      data-testid={props.testId === null ? undefined : props.testId}
      className={clsx(control.control, invalid && control.invalid, focus.ring, styles.input)}
      type={props.type}
      name={props.name}
      value={props.value}
      onChange={(event: ChangeEvent<HTMLInputElement>) => props.onChange(event.currentTarget.value)}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      autoComplete={props.autoComplete}
      disabled={props.disabled}
      maxLength={props.maxLength === null ? undefined : props.maxLength}
      {...aria}
    />
  )
}

/** Single-line text input. `testId` lands on the <input> so tests can type into it. */
export const TextField = (props: TextFieldProps) => {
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
