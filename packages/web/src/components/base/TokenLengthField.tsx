import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { Field } from './Field.js'
import { hasContent, useFieldAria } from './fieldContext.js'
import control from './control.module.css'
import focus from './focusRing.module.css'
import styles from './TextField.module.css'

export type TokenLengthFieldProps = {
  /** Current stored value; null is an empty preset sampler value. */
  readonly value: number | null
  /** Called once the field is left or Enter is pressed; false reverts the draft. */
  readonly onCommit: (value: number | null) => boolean | Promise<boolean>
  readonly label: ReactNode
  readonly hint: ReactNode
  readonly error: ReactNode
  readonly min: number
  readonly max: number
  readonly disabled: boolean
  readonly testId: string | null
  /** True once the draft is valid and committed; false after a rejected blur. */
  readonly onValidityChange?: (valid: boolean) => void
}

type ParsedTokenLength =
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'value'; readonly value: number }

const TOKEN_LENGTH_PATTERN = /^(\d+(?:\.\d+)?)\s*([km]?)$/i

/** Parses `8192`, `8k`, `8K` and `1M`; decimals must expand to a whole token count. */
const parseTokenLength = (input: string): ParsedTokenLength => {
  const text = input.trim()
  if (text === '') {
    return { kind: 'empty' }
  }
  const match = TOKEN_LENGTH_PATTERN.exec(text)
  if (match === null) {
    return { kind: 'invalid' }
  }
  const amount = Number(match[1])
  const suffix = match[2]?.toLowerCase()
  const value = amount * (suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1)
  if (!Number.isSafeInteger(value)) {
    return { kind: 'invalid' }
  }
  return { kind: 'value', value }
}

const displayOf = (value: number | null): string => (value === null ? '' : String(value))

type InputProps = {
  readonly testId: string | null
  readonly id: string
  readonly draft: string
  readonly invalid: boolean
  readonly disabled: boolean
  readonly onChange: (event: ChangeEvent<HTMLInputElement>) => void
  readonly onFocus: () => void
  readonly onBlur: (event: React.FocusEvent<HTMLInputElement>) => void
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

const Input = ({ testId, id, draft, invalid, disabled, onChange, onFocus, onBlur, onKeyDown }: InputProps) => {
  const aria = useFieldAria()
  return (
    <input
      id={id}
      data-testid={testId === null ? undefined : testId}
      className={clsx(control.control, invalid && control.invalid, focus.ring, styles.input)}
      type="text"
      inputMode="text"
      autoComplete="off"
      spellCheck={false}
      value={draft}
      onChange={onChange}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      disabled={disabled}
      {...aria}
    />
  )
}

/**
 * Token count input. Values commit on blur or Enter, never per keystroke, so editing
 * `8192` does not briefly persist `8`. `8k`, `8K` and `1M` are accepted and normalized
 * to the stored integer. `testId` lands on the <input>.
 */
export const TokenLengthField = (props: TokenLengthFieldProps) => {
  const t = useTranslate()
  const inputId = useId()
  const [draft, setDraft] = useState(() => displayOf(props.value))
  const [localError, setLocalError] = useState<string | null>(null)
  const editing = useRef(false)
  const editVersion = useRef(0)
  const cancelling = useRef(false)

  // The stored value is the source once the field is not being edited. A focus in progress
  // keeps its draft, so a save elsewhere never overwrites what the reader is typing.
  useEffect(() => {
    if (!editing.current) {
      setDraft(displayOf(props.value))
    }
  }, [props.value])

  const commit = async (text: string): Promise<void> => {
    const version = editVersion.current
    const parsed = parseTokenLength(text)
    if (parsed.kind === 'invalid') {
      setLocalError(t('tokenLengthInvalid'))
      props.onValidityChange?.(false)
      return
    }
    if (parsed.kind === 'empty') {
      if (props.value === null) {
        setLocalError(null)
        props.onValidityChange?.(true)
        return
      }
      const accepted = await props.onCommit(null)
      if (editVersion.current !== version) {
        return
      }
      setLocalError(accepted ? null : t('tokenLengthRequired'))
      setDraft(accepted ? '' : displayOf(props.value))
      props.onValidityChange?.(accepted)
      return
    }
    if (parsed.value < props.min || parsed.value > props.max) {
      setLocalError(t('tokenLengthRange', { min: String(props.min), max: String(props.max) }))
      props.onValidityChange?.(false)
      return
    }
    if (parsed.value === props.value) {
      setLocalError(null)
      setDraft(displayOf(props.value))
      props.onValidityChange?.(true)
      return
    }
    const accepted = await props.onCommit(parsed.value)
    if (editVersion.current !== version) {
      return
    }
    setLocalError(null)
    setDraft(accepted ? displayOf(parsed.value) : displayOf(props.value))
    props.onValidityChange?.(accepted)
  }

  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    editVersion.current += 1
    setDraft(event.currentTarget.value)
    setLocalError(null)
  }

  const onFocus = (): void => {
    editing.current = true
    editVersion.current += 1
  }

  const onBlur = (event: React.FocusEvent<HTMLInputElement>): void => {
    editing.current = false
    if (cancelling.current) {
      cancelling.current = false
      return
    }
    void commit(event.currentTarget.value)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelling.current = true
      setDraft(displayOf(props.value))
      setLocalError(null)
      props.onValidityChange?.(true)
      event.currentTarget.blur()
    }
  }

  const message = localError ?? props.error
  return (
    <Field
      label={props.label}
      hint={props.hint}
      error={message}
      htmlFor={inputId}
      testId={null}
    >
      <Input
        testId={props.testId}
        id={inputId}
        draft={draft}
        invalid={hasContent(message)}
        disabled={props.disabled}
        onChange={onChange}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      />
    </Field>
  )
}