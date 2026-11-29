import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { HORIZONTAL_KEYS, rovingIndex } from './roving.js'
import focus from './focusRing.module.css'
import styles from './Tabs.module.css'

export type TabItem<T extends string> = {
  readonly value: T
  readonly label: ReactNode
}

export type TabsProps<T extends string> = {
  readonly items: ReadonlyArray<TabItem<T>>
  readonly value: T
  readonly onChange: (value: T) => void
  readonly ariaLabel: string
  /** Each tab gets the test id `${testIdPrefix}-${value}` so a test can pick one by name. */
  readonly testIdPrefix: string
}

/**
 * Horizontal tab list. The selected tab is the single tab stop; Left and Right move the
 * selection together with the focus, Home and End jump to the ends.
 */
export const Tabs = <T extends string>({ items, value, onChange, ariaLabel, testIdPrefix }: TabsProps<T>) => {
  const listRef = useRef<HTMLDivElement>(null)
  const hasSelection = items.some((item) => item.value === value)

  // A narrow container scrolls its tabs instead of clipping them; keep the active tab visible.
  useEffect(() => {
    const list = listRef.current
    const selected = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!list || !selected) {
      return
    }
    const left = selected.offsetLeft
    const right = left + selected.offsetWidth
    if (left < list.scrollLeft) {
      list.scrollLeft = left
    } else if (right > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = right - list.clientWidth
    }
  }, [value])

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = rovingIndex(event.key, index, items.length, HORIZONTAL_KEYS)
    if (target < 0) {
      return
    }
    event.preventDefault()
    const item = items[target]
    if (item === undefined) {
      return
    }
    onChange(item.value)
    listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
  }

  return (
    <div ref={listRef} role="tablist" aria-label={ariaLabel} className={styles.list}>
      {items.map((item, index) => {
        const selected = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            data-testid={`${testIdPrefix}-${item.value}`}
            aria-selected={selected}
            tabIndex={selected || (!hasSelection && index === 0) ? 0 : -1}
            className={clsx(styles.tab, selected && styles.selected, focus.ring)}
            onClick={() => onChange(item.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
