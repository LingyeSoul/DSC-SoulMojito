import type { ReactNode } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { Tooltip as TooltipRoot, TooltipContent, TooltipTrigger } from '../ui/tooltip.js'
import styles from './Tooltip.module.css'

export type TooltipPlacement = 'top' | 'bottom'

const ENTER_DELAY = 100

/**
 * 悬停 100ms 后出现，离开立即消失，移动端不显示。
 * 触发元素外包一层 display: contents，不影响布局。
 */
export const Tooltip = ({
  content,
  placement,
  children,
}: {
  content: ReactNode
  placement?: TooltipPlacement
  children: ReactNode
}) => {
  const isMobile = useIsMobile()
  const enabled = !isMobile && Boolean(content)
  const side = placement ?? 'top'
  return (
    <TooltipRoot disabled={!enabled}>
      <TooltipTrigger
        render={<span className={styles.trigger} />}
        delay={ENTER_DELAY}
        closeDelay={0}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={4} className={styles.tooltip}>
        {content}
      </TooltipContent>
    </TooltipRoot>
  )
}
