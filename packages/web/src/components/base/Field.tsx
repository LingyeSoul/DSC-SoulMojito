import { useId, type ReactNode } from 'react'
import clsx from 'clsx'
import { FieldStateContext, hasContent, type FieldState } from './fieldContext.js'
import styles from './Field.module.css'

export type FieldProps = {
  readonly label: ReactNode
  /** Persistent help text. It gives way to the error while one is shown. */
  readonly hint: ReactNode
  /** Validation message. Pass null when there is no error. */
  readonly error: ReactNode
  /** DOM id of the control the label points at; null when the control names itself. */
  readonly htmlFor: string | null
  readonly children: ReactNode
  readonly testId: string | null
}

/**
 * Label, control and message. The label points at the control through `htmlFor`; the hint or
 * error is published through FieldStateContext so the control can reference it with
 * `useFieldAria` (aria-describedby, aria-invalid).
 */
export const Field = ({ label, hint, error, htmlFor, children, testId }: FieldProps) => {
  const messageId = useId()
  const invalid = hasContent(error)
  const state: FieldState = {
    describedBy: invalid || hasContent(hint) ? messageId : null,
    invalid,
  }
  return (
    <FieldStateContext.Provider value={state}>
      <div className={styles.field} data-testid={testId === null ? undefined : testId}>
        {hasContent(label) ? (
          <label className={styles.label} htmlFor={htmlFor === null ? undefined : htmlFor}>
            {label}
          </label>
        ) : null}
        {children}
        {invalid ? (
          <div id={messageId} className={clsx(styles.message, styles.error)}>
            {error}
          </div>
        ) : hasContent(hint) ? (
          <div id={messageId} className={styles.message}>
            {hint}
          </div>
        ) : null}
      </div>
    </FieldStateContext.Provider>
  )
}
