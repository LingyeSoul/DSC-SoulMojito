import { useTranslate } from '../../i18n/index.js'
import { IconButton } from '../base/IconButton.js'
import { IconChevronLeft16, IconChevronRight16, IconRefresh16 } from '../base/icons-extra.js'
import { selectSwipe } from '../../services/chat/store.js'
import styles from './SwipeBar.module.css'

interface SwipeBarProps {
  readonly messageIndex: number
  readonly swipeId: number
  readonly swipeCount: number
  /** The last reply can grow a new version from the bar. */
  readonly canGenerate: boolean
  readonly disabled: boolean
  readonly onGenerate: () => void
}

/** Switches between the versions of a reply; at the newest version the right arrow writes a new one. */
export const SwipeBar = ({
  messageIndex,
  swipeId,
  swipeCount,
  canGenerate,
  disabled,
  onGenerate,
}: SwipeBarProps) => {
  const t = useTranslate()
  const atEnd = swipeId >= swipeCount - 1
  return (
    <div className={styles.bar} role="group" aria-label={t('swipeLabel')}>
      <IconButton
        icon={<IconChevronLeft16 />}
        tooltip={t('swipePrevious')}
        tooltipPlacement="top"
        disabled={disabled || swipeId === 0}
        onClick={() => void selectSwipe(messageIndex, swipeId - 1)}
      />
      {swipeCount > 1 ? (
        <span className={styles.counter} aria-live="polite">
          {t('swipePosition', { current: swipeId + 1, total: swipeCount })}
        </span>
      ) : null}
      {atEnd ? (
        <IconButton
          icon={<IconRefresh16 />}
          tooltip={canGenerate ? t('swipeNew') : t('swipeNext')}
          tooltipPlacement="top"
          disabled={disabled || !canGenerate}
          onClick={onGenerate}
        />
      ) : (
        <IconButton
          icon={<IconChevronRight16 />}
          tooltip={t('swipeNext')}
          tooltipPlacement="top"
          disabled={disabled}
          onClick={() => void selectSwipe(messageIndex, swipeId + 1)}
        />
      )}
    </div>
  )
}
