import clsx from 'clsx'
import { div as MotionDiv } from 'motion/react-m'
import { transition as motionTransition } from '@animate-ui/react/utils/motion'
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { Modal } from './Modal.js'
import styles from './SideNavDialog.module.css'

export interface SideNavSection<T extends string> {
  readonly value: T
  readonly label: TranslationKey
  readonly icon: ReactNode
  /** Optional section heading; consecutive items with the same group share one label. */
  readonly group?: TranslationKey
}

interface SideNavDialogProps<T extends string> {
  readonly title: string
  readonly sections: readonly SideNavSection<T>[]
  readonly section: T
  readonly onSectionChange: (section: T) => void
  readonly onClose: () => void
  readonly testIdPrefix: string
  /** `large` gives the library more room on desktop; phones stay full-screen. */
  readonly size: 'default' | 'large'
  readonly children: ReactNode
}

/**
 * A dialog with a section list beside its content: a column on desktop, a row of
 * tabs above the content on phones. The selected section is the single tab stop;
 * Left, Right, Home and End move it together with the focus.
 */
export const SideNavDialog = <T extends string>({
  title,
  sections,
  section,
  onSectionChange,
  onClose,
  testIdPrefix,
  size,
  children,
}: SideNavDialogProps<T>) => {
  const t = useTranslate()
  const panelId = useId()
  const navRef = useRef<HTMLDivElement>(null)
  const [focusSection, setFocusSection] = useState<T | null>(null)

  // Keep the selected section visible on a deep link or keyboard move, and recover
  // focus when a content control switched sections and unmounted itself.
  useEffect(() => {
    const selected = navRef.current?.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]'
    )
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (selected !== undefined && selected !== null && document.activeElement === document.body) {
      selected.focus({ preventScroll: true })
    }
  }, [section])

  useEffect(() => {
    if (focusSection === null) {
      return
    }
    document.querySelector<HTMLElement>(`[data-testid="${testIdPrefix}-${focusSection}"]`)?.focus()
    setFocusSection(null)
  }, [focusSection, testIdPrefix])

  const moveTo = (target: number): void => {
    const next = sections[target]
    if (next === undefined) {
      return
    }
    onSectionChange(next.value)
    setFocusSection(next.value)
  }

  const onKeyDown = (index: number, key: string): void => {
    if (key === 'ArrowRight' || key === 'ArrowDown') {
      moveTo((index + 1) % sections.length)
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      moveTo((index - 1 + sections.length) % sections.length)
    } else if (key === 'Home') {
      moveTo(0)
    } else if (key === 'End') {
      moveTo(sections.length - 1)
    }
  }

  return (
    <Modal
      title={title}
      closable
      className={clsx(styles.dialog, size === 'large' && styles.large)}
      headerClassName={styles.header}
      titleClassName={styles.title}
      mainClassName={styles.main}
      onClose={onClose}
    >
      <div className={styles.body}>
        <div ref={navRef} role="tablist" aria-label={title} className={styles.navigation}>
          {sections.map((item, index) => {
            const previous = sections[index - 1]
            const group = item.group
            const selected = item.value === section
            return (
              <Fragment key={item.value}>
                {group !== undefined && group !== previous?.group ? (
                  <div className={styles.groupLabel} aria-hidden="true">
                    {t(group)}
                  </div>
                ) : null}
                <button
                  type="button"
                  role="tab"
                  id={`${panelId}-tab-${item.value}`}
                  data-testid={`${testIdPrefix}-${item.value}`}
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  className={clsx(styles.navItem, selected && styles.navItemActive)}
                  onClick={() => onSectionChange(item.value)}
                  onKeyDown={(event) => onKeyDown(index, event.key)}
                >
                  {item.icon}
                  {t(item.label)}
                </button>
              </Fragment>
            )
          })}
        </div>
        <div
          role="tabpanel"
          id={panelId}
          aria-labelledby={`${panelId}-tab-${section}`}
          className={styles.content}
        >
          <MotionDiv
            key={section}
            initial={{ opacity: 0, transform: 'translateY(4px)' }}
            animate={{ opacity: 1, transform: 'translateY(0px)' }}
            transition={motionTransition.reveal}
          >
            {children}
          </MotionDiv>
        </div>
      </div>
    </Modal>
  )
}
