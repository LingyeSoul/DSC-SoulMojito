import clsx from 'clsx'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import styles from './Menu.module.css'

export type MenuOption = {
  key: string
  label: string
  icon: ReactNode
  /** A muted second line, such as the commands a quick reply set runs. */
  detail?: string
  danger?: boolean
  /** A disabled option stays in the list, does not react and does not close the menu. */
  disabled?: boolean
  /** Stable hook for tests; the menu is portalled, so the label alone is a weak selector. */
  testId?: string
  onSelect: () => void
}

/** 点击触发，向下展开；点外部或 Esc 关闭 */
export const Menu = ({
  options,
  children,
}: {
  options: MenuOption[]
  children: (props: { open: boolean }) => ReactNode
}) => {
  const [open, setOpen] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  // The first enabled item takes focus so the menu is usable without a pointer.
  useEffect(() => {
    if (!open) {
      return
    }
    listRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true })
  }, [open])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const menu = listRef.current
    if (menu === null) {
      return
    }
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      return
    }
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
    if (items.length === 0) {
      return
    }
    const current = items.findIndex((item) => item === document.activeElement)
    let next: number | null = null
    if (event.key === 'ArrowDown') {
      next = current === -1 ? 0 : (current + 1) % items.length
    } else if (event.key === 'ArrowUp') {
      next = current === -1 ? items.length - 1 : (current - 1 + items.length) % items.length
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = items.length - 1
    }
    if (next === null) {
      return
    }
    event.preventDefault()
    items[next]?.focus({ preventScroll: true })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<span className={styles.anchor} />}
        nativeButton={false}
      >
        {children({ open })}
      </PopoverTrigger>
      <PopoverContent
        role="menu"
        align="start"
        alignOffset={-5}
        sideOffset={4}
        positionerClassName={styles.positioner}
        className={clsx('glass-scope', styles.menu)}
        onKeyDown={onKeyDown}
      >
        <div ref={listRef}>
          {options.map((option) => (
            <button
              key={option.key}
              type="button"
              role="menuitem"
              tabIndex={-1}
              data-testid={option.testId}
              disabled={option.disabled === true}
              className={clsx(styles.option, option.danger && styles.danger)}
              onClick={() => {
                setOpen(false)
                option.onSelect()
              }}
            >
              <span className={styles.icon}>{option.icon}</span>
              <span className={styles.text}>
                <span>{option.label}</span>
                {option.detail ? <span className={styles.detail}>{option.detail}</span> : null}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
