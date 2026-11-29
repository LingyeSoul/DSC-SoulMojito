import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type WheelEvent } from 'react'
import clsx from 'clsx'
import { span as MotionSpan } from 'motion/react-m'
import { spring, transition as motionTransition, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { HORIZONTAL_KEYS, rovingIndex } from './roving.js'
import focus from './focusRing.module.css'
import styles from './Tabs.module.css'

export type TabItem<T extends string> = {
  readonly value: T
  readonly label: ReactNode
  readonly icon?: ReactNode
  readonly badge?: string | number | null
  readonly dot?: boolean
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
 * selection together with the focus, Home and End jump to the ends. Overflows horizontally
 * with edge fade masks and wheel-to-horizontal scroll instead of wrapping into messy rows.
 */
export const Tabs = <T extends string>({ items, value, onChange, ariaLabel, testIdPrefix }: TabsProps<T>) => {
  const listRef = useRef<HTMLDivElement>(null)
  const indicatorId = useId()
  const reduce = useShouldReduceMotion()
  const hasSelection = items.some((item) => item.value === value)
  const [overflow, setOverflow] = useState<{ left: boolean; right: boolean }>({ left: false, right: false })

  const syncOverflow = (): void => {
    const list = listRef.current
    if (!list) {
      return
    }
    const left = list.scrollLeft > 2
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 2
    setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }

  // Keep the active tab visible when selected or when the container resizes.
  useEffect(() => {
    const list = listRef.current
    const selected = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (list && selected) {
      const left = selected.offsetLeft
      const right = left + selected.offsetWidth
      const pad = 16
      if (left - pad < list.scrollLeft) {
        list.scrollLeft = Math.max(0, left - pad)
      } else if (right + pad > list.scrollLeft + list.clientWidth) {
        list.scrollLeft = right + pad - list.clientWidth
      }
    }
    syncOverflow()
  }, [value, items.length])

  useEffect(() => {
    const list = listRef.current
    if (!list || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(syncOverflow)
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  const onWheel = (event: WheelEvent<HTMLDivElement>): void => {
    const list = listRef.current
    if (!list || list.scrollWidth <= list.clientWidth) {
      return
    }
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      list.scrollLeft += event.deltaY
      syncOverflow()
    }
  }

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
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      data-overflow-left={overflow.left ? 'true' : 'false'}
      data-overflow-right={overflow.right ? 'true' : 'false'}
      className={styles.list}
      onScroll={syncOverflow}
      onWheel={onWheel}
    >
      {items.map((item, index) => {
        const selected = item.value === value
        const hasBadge = item.badge !== undefined && item.badge !== null && item.badge !== '' && item.badge !== 0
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
            {selected ? (
              <MotionSpan
                layoutId={indicatorId}
                className={styles.pill}
                transition={reduce ? motionTransition.instant : spring.selection}
                aria-hidden="true"
              />
            ) : null}
            {item.icon ? (
              <span className={styles.icon} aria-hidden="true">
                {item.icon}
              </span>
            ) : null}
            <span className={styles.label}>{item.label}</span>
            {hasBadge ? (
              <span className={styles.badge} aria-hidden="true">
                {item.badge}
              </span>
            ) : item.dot ? (
              <span className={styles.dot} aria-hidden="true" />
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
