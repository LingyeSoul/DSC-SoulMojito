import clsx from 'clsx'
import { button as MotionButton } from 'motion/react-m'
import type { HTMLMotionProps } from 'motion/react'
import type { ButtonHTMLAttributes } from 'react'
import styles from './Button.module.css'
import { usePressFeedback } from './press.js'

export const Button = ({
  variant = 'primary',
  size = 'l',
  block = false,
  className,
  ...props
}: {
  variant?: 'primary' | 'outlined' | 'danger' | 'dangerOutlined'
  size?: 'l' | 'm' | 's'
  block?: boolean
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onAnimationStart' | 'onAnimationEnd' | 'onAnimationIteration'>) => {
  const press = usePressFeedback()
  return (
    <MotionButton
      type="button"
      className={clsx(styles.button, styles[variant], styles[size], block && styles.block, className)}
      {...press}
      {...(props as HTMLMotionProps<'button'>)}
    />
  )
}
