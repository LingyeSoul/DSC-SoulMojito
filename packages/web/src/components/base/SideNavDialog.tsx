import clsx from 'clsx'
import { div as MotionDiv } from 'motion/react-m'
import { transition as motionTransition } from '@animate-ui/react/utils/motion'
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { Modal } from './Modal.js'
import { SearchField } from './SearchField.js'
import styles from './SideNavDialog.module.css'

export interface SideNavSection<T extends string> {
  readonly value: T
  readonly label: TranslationKey
  readonly icon: ReactNode
  /** Optional section heading; consecutive items with the same group share one label. */
  readonly group?: TranslationKey
  /** Extra search terms in either language, so feature names find their section. */
  readonly keywords?: readonly string[]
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
  const [navElement, setNavElement] = useState<HTMLDivElement | null>(null)
  const [focusSection, setFocusSection] = useState<T | null>(null)
  const [query, setQuery] = useState('')

  // The dialog mounts closed for one layout pass; state exposes the strip when it
  // finally exists, so the initial deep link can be scrolled into view.
  const attachNav = useCallback((element: HTMLDivElement | null): void => {
    navRef.current = element
    setNavElement(element)
  }, [])

  const visibleSections = useMemo(() => {
    const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) {
      return sections
    }
    return sections.filter((item) => {
      const haystack = [
        t(item.label),
        item.value,
        item.group === undefined ? '' : t(item.group),
        ...(item.keywords ?? []),
      ]
        .join(' ')
        .toLocaleLowerCase()
      return tokens.every((token) => haystack.includes(token))
    })
  }, [query, sections, t])

  // Keep the selected section visible on a deep link, a keyboard move or a filter
  // change; recover focus when a content control switched sections and unmounted itself.
  useEffect(() => {
    const nav = navElement
    const selected = nav?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (nav === undefined || nav === null || selected === null || selected === undefined) {
      return
    }
    // A deep link opens with the selected section already active. On phones the
    // rail turns into a horizontal strip after layout, so scroll on the next
    // frame and center the tab explicitly when scrollIntoView was too early.
    const scrollSelected = (): void => {
      const navRect = nav.getBoundingClientRect()
      const tabRect = selected.getBoundingClientRect()
      if (nav.scrollHeight > nav.clientHeight) {
        const visible = tabRect.top >= navRect.top && tabRect.bottom <= navRect.bottom
        if (!visible) {
          nav.scrollTop += tabRect.top - navRect.top - (nav.clientHeight - tabRect.height) / 2
        }
      }
      if (nav.scrollWidth > nav.clientWidth) {
        const visible = tabRect.left >= navRect.left && tabRect.right <= navRect.right
        if (!visible) {
          nav.scrollLeft += tabRect.left - navRect.left - (nav.clientWidth - tabRect.width) / 2
        }
      }
    }
    const frame = requestAnimationFrame(() => {
      selected.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      scrollSelected()
    })
    // The dialog animates in and the phone rail becomes horizontal after this
    // effect runs; retry once the strip has its real size.
    const observer = new ResizeObserver(scrollSelected)
    observer.observe(nav)
    if (document.activeElement === document.body) {
      selected.focus({ preventScroll: true })
    }
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [navElement, section, query])

  useEffect(() => {
    if (focusSection === null) {
      return
    }
    document.querySelector<HTMLElement>(`[data-testid="${testIdPrefix}-${focusSection}"]`)?.focus()
    setFocusSection(null)
  }, [focusSection, testIdPrefix])

  const moveTo = (target: number): void => {
    const next = visibleSections[target]
    if (next === undefined) {
      return
    }
    onSectionChange(next.value)
    setFocusSection(next.value)
  }

  const onKeyDown = (index: number, key: string): void => {
    if (visibleSections.length === 0) {
      return
    }
    if (key === 'ArrowRight' || key === 'ArrowDown') {
      moveTo((index + 1) % visibleSections.length)
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      moveTo((index - 1 + visibleSections.length) % visibleSections.length)
    } else if (key === 'Home') {
      moveTo(0)
    } else if (key === 'End') {
      moveTo(visibleSections.length - 1)
    }
  }

  const focusTab = (edge: 'first' | 'last'): void => {
    const tabs = navRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')
    if (tabs === undefined || tabs.length === 0) {
      return
    }
    tabs[edge === 'first' ? 0 : tabs.length - 1]?.focus()
  }

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape' && query !== '') {
      event.stopPropagation()
      event.preventDefault()
      setQuery('')
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusTab('first')
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusTab('last')
      return
    }
    if (event.key === 'Enter' && visibleSections.length > 0) {
      event.preventDefault()
      moveTo(0)
    }
  }

  const jumpTo = (value: string): void => {
    const next = sections.find((item) => item.value === value)
    if (next !== undefined) {
      onSectionChange(next.value)
      setFocusSection(next.value)
    }
  }

  const grouped = sections.reduce<
    Array<{ readonly group: TranslationKey | undefined; readonly items: SideNavSection<T>[] }>
  >((groups, item) => {
    const last = groups.at(-1)
    if (last !== undefined && last.group === item.group) {
      last.items.push(item)
      return groups
    }
    groups.push({ group: item.group, items: [item] })
    return groups
  }, [])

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
        <div className={styles.rail}>
          <div className={styles.searchBar}>
            <SearchField
              value={query}
              onChange={setQuery}
              onKeyDown={onSearchKeyDown}
              placeholder={t('panelSearchSections')}
              ariaLabel={t('panelSearchSectionsLabel')}
              testId="panel-section-search"
            />
            <select
              className={styles.mobileJump}
              aria-label={t('panelJumpSection')}
              data-testid="panel-section-jump"
              value=""
              onChange={(event) => jumpTo(event.currentTarget.value)}
            >
              <option value="">{t('panelJumpSection')}</option>
              {grouped.map((entry) =>
                entry.group === undefined ? (
                  <Fragment key={`jump-${entry.items[0]?.value ?? 'ungrouped'}`}>
                    {entry.items.map((item) => (
                      <option key={item.value} value={item.value}>
                        {t(item.label)}
                      </option>
                    ))}
                  </Fragment>
                ) : (
                  <optgroup key={`jump-${entry.group}`} label={t(entry.group)}>
                    {entry.items.map((item) => (
                      <option key={item.value} value={item.value}>
                        {t(item.label)}
                      </option>
                    ))}
                  </optgroup>
                )
              )}
            </select>
          </div>
          <div ref={attachNav} role="tablist" aria-label={title} className={styles.navigation}>
            {visibleSections.length === 0 ? (
              <p className={styles.noMatches} data-testid="panel-search-empty">
                {t('panelSearchEmpty')}
              </p>
            ) : (
              visibleSections.map((item, index) => {
                const previous = visibleSections[index - 1]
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
              })
            )}
          </div>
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
