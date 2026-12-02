import clsx from 'clsx'
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from './anchored.js'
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
  children: (props: { open: boolean; toggle: () => void }) => ReactNode
}) => {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  // 左侧对齐并再左移 5px，让菜单文字与触发元素图标对齐
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { align: 'start', alignOffset: -5, offset: 4 }
  )

  /** Returns focus to the control that opened the menu. */
  const focusTrigger = useCallback(() => {
    const trigger = anchorRef.current?.querySelector<HTMLElement>('button:not(:disabled)')
    trigger?.focus({ preventScroll: true })
  }, [anchorRef])

  useDismiss(open, [anchorRef, floatingRef], close)

  // The first enabled item takes focus so the menu is usable without a pointer.
  useEffect(() => {
    if (!open) {
      return
    }
    floatingRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true })
  }, [open, floatingRef])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const menu = floatingRef.current
    if (menu === null) {
      return
    }
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      close()
      requestAnimationFrame(focusTrigger)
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
    <>
      <span ref={anchorRef} className={styles.anchor}>
        {children({ open, toggle: () => setOpen((value) => !value) })}
      </span>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.menu}
              style={position ?? undefined}
              role="menu"
              onKeyDown={onKeyDown}
            >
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
                    close()
                    option.onSelect()
                    requestAnimationFrame(() => {
                      if (document.activeElement === document.body) {
                        focusTrigger()
                      }
                    })
                  }}
                >
                  <span className={styles.icon}>{option.icon}</span>
                  <span className={styles.text}>
                    <span>{option.label}</span>
                    {option.detail ? <span className={styles.detail}>{option.detail}</span> : null}
                  </span>
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
