import clsx from 'clsx'
import { div as MotionDiv } from 'motion/react-m'
import { transition as motionTransition } from '@animate-ui/react/utils/motion'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { Modal } from './Modal.js'
import styles from './SideNavDialog.module.css'

export interface SideNavSection<T extends string> {
  readonly value: T
  readonly label: TranslationKey
  readonly icon: ReactNode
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
  const [focusSection, setFocusSection] = useState<T | null>(null)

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
        <div role="tablist" aria-label={title} className={styles.navigation}>
          {sections.map((item, index) => {
            const selected = item.value === section
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                data-testid={`${testIdPrefix}-${item.value}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className={clsx(styles.navItem, selected && styles.navItemActive)}
                onClick={() => onSectionChange(item.value)}
                onKeyDown={(event) => onKeyDown(index, event.key)}
              >
                {item.icon}
                {t(item.label)}
              </button>
            )
          })}
        </div>
        <div role="tabpanel" className={styles.content}>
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
