import clsx from 'clsx'
import { Fragment, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import { IconCheckOutline16, IconChevronDownOutline14 } from './icons.js'
import styles from './Select.module.css'

export type SelectOption<T extends string> = {
  value: T
  label: string
  lang?: string
  /** Heading shown above a run of options; consecutive options share one. */
  group?: string
  /** Stable hook for tests; options are portalled, so a label alone can move with the locale. */
  testId?: string
}

/**
 * 胶囊形选择器：触发器高 36px、圆角 18px、浅灰底，下拉菜单选中项右侧打勾；
 * 点外部或 Esc 关闭。value 不匹配任何选项时触发器显示 placeholder。
 */
export const Select = <T extends string>({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  className,
  testId,
  disabled = false,
}: {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
  testId?: string
  disabled?: boolean
}) => {
  const [open, setOpen] = useState(false)
  const current = options.find((option) => option.value === value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={clsx(styles.trigger, open && styles.open, className)}
        data-testid={testId}
        data-value={value}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        disabled={disabled}
      >
        {current ? (
          <span lang={current.lang}>{current.label}</span>
        ) : (
          <span className={styles.placeholder}>{placeholder}</span>
        )}
        <span className={styles.arrow}>
          <IconChevronDownOutline14 />
        </span>
      </PopoverTrigger>
      <PopoverContent
        role="listbox"
        aria-label={ariaLabel}
        align="end"
        sideOffset={4}
        positionerClassName={styles.positioner}
        className={clsx('glass-scope', styles.menu)}
      >
        {options.map((option, index) => (
          <Fragment key={option.value}>
            {option.group !== undefined && option.group !== options[index - 1]?.group ? (
              <div className={styles.group} role="presentation">
                {option.group}
              </div>
            ) : null}
            <div
              role="option"
              lang={option.lang}
              data-testid={option.testId}
              aria-selected={option.value === value}
              className={styles.option}
              onClick={() => {
                setOpen(false)
                onChange(option.value)
              }}
            >
              <span>{option.label}</span>
              {option.value === value ? <IconCheckOutline16 /> : null}
            </div>
          </Fragment>
        ))}
      </PopoverContent>
    </Popover>
  )
}
