import { useId, type ChangeEvent, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { IconSearch16, IconX16 } from './icons-extra.js'
import focus from './focusRing.module.css'
import styles from './SearchField.module.css'

export type SearchFieldProps = {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly placeholder: string
  readonly ariaLabel: string
  readonly testId: string | null
  /** Keyboard navigation owned by the surrounding dialog. */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
}

/** Pill-shaped search input with a leading icon and a clear button while it has text. */
export const SearchField = (props: SearchFieldProps) => {
  const t = useTranslate()
  const inputId = useId()
  return (
    <div className={styles.wrap}>
      <span className={styles.icon} aria-hidden="true">
        <IconSearch16 />
      </span>
      <input
        id={inputId}
        data-testid={props.testId === null ? undefined : props.testId}
        className={clsx(styles.input, focus.ring)}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={props.ariaLabel}
        value={props.value}
        onChange={(event: ChangeEvent<HTMLInputElement>) => props.onChange(event.currentTarget.value)}
        onKeyDown={props.onKeyDown}
        placeholder={props.placeholder}
      />
      {props.value === '' ? null : (
        <button
          type="button"
          className={clsx(styles.clear, focus.ring)}
          aria-label={t('clear')}
          onClick={() => props.onChange('')}
        >
          <IconX16 />
        </button>
      )}
    </div>
  )
}
