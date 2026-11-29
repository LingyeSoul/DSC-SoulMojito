import { useEffect, type PointerEvent as ReactPointerEvent } from 'react'
import type { ChatMessageView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { formatCount, formatExactCount } from '../../utils/datetime.js'
import { useDelayedOpen } from '../base/anchored.js'
import { IconDatabase16 } from '../base/icons-extra.js'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import styles from './MessageUsage.module.css'

/** Hover opens after a beat so a pointer crossing the row does not flash the card. */
const HOVER_OPEN_DELAY = 80
/** Moving from the pill into the card crosses a 6px gap; give that trip time. */
const HOVER_CLOSE_DELAY = 160

interface MessageUsageProps {
  readonly message: ChatMessageView
}

interface UsageRowProps {
  readonly label: string
  readonly value: string
}

/** One label/value line of the usage card. */
const UsageRow = ({ label, value }: UsageRowProps) => (
  <>
    <span className={styles.label}>{label}</span>
    <span className={styles.value}>{value}</span>
  </>
)

/**
 * The tokens one reply consumed: a compact pill in the action row, and the
 * provider's own breakdown in a Solid Glass popover above it. Older replies
 * only carry the text-length estimate, so the card says so instead of
 * inventing a breakdown.
 */
export const MessageUsage = ({ message }: MessageUsageProps) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const { open, setOpen, schedule, cancel } = useDelayedOpen()

  useEffect(() => () => cancel(), [cancel])

  const enterFromMouse = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.pointerType !== 'mouse') {
      return
    }
    cancel()
    schedule(true, HOVER_OPEN_DELAY)
  }

  const keepOpenFromMouse = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.pointerType !== 'mouse') {
      return
    }
    cancel()
    schedule(true, 0)
  }

  const leaveFromMouse = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.pointerType !== 'mouse') {
      return
    }
    schedule(false, HOVER_CLOSE_DELAY)
  }

  const usage = message.usage
  const total = usage?.total ?? message.tokenCount
  if (total === null) {
    return null
  }
  const model = [message.provider, message.model].filter((part) => part !== null).join(' / ')
  const cachePrompt = usage === null ? 0 : usage.cacheRead + usage.input
  const cachePercent =
    usage === null || cachePrompt === 0 ? null : (usage.cacheRead / cachePrompt) * 100
  const cacheLabel =
    cachePercent === null
      ? ''
      : `${Number.isInteger(cachePercent) ? String(cachePercent) : cachePercent.toFixed(1)}%`

  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next)}>
      <PopoverTrigger
        type="button"
        className={styles.trigger}
        aria-label={t('messageUsageLabel', { count: formatCount(total) })}
        title={t('messageUsageLabel', { count: formatCount(total) })}
        onPointerEnter={enterFromMouse}
        onPointerLeave={leaveFromMouse}
        data-testid="message-usage"
      >
        <IconDatabase16 />
        <span className={styles.triggerText}>
          {t('messageUsagePill', { count: formatCount(total) })}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        aria-label={t('messageUsageTitle')}
        className={`glass-scope ${styles.card}`}
        onPointerEnter={keepOpenFromMouse}
        onPointerLeave={leaveFromMouse}
        data-testid="message-usage-card"
      >
        <div className={styles.header}>
          <span className={styles.headerLabel}>
            <IconDatabase16 />
            {t('messageUsageTitle')}
          </span>
          <span className={styles.headerTotal}>
            {t('messageUsageTokens', { count: formatExactCount(total, locale) })}
          </span>
        </div>
        <div className={styles.rows}>
          {model === '' ? null : <UsageRow label={t('messageUsageProvider')} value={model} />}
          {usage === null ? (
            <p className={styles.note}>{t('messageUsageEstimated')}</p>
          ) : (
            <>
              {cachePercent === null ? null : (
                <UsageRow label={t('messageUsageCacheHit')} value={cacheLabel} />
              )}
              <UsageRow
                label={t('messageUsageUncachedInput')}
                value={t('messageUsageTokens', { count: formatExactCount(usage.input, locale) })}
              />
              {usage.cacheRead === 0 ? null : (
                <UsageRow
                  label={t('messageUsageCacheRead')}
                  value={t('messageUsageTokens', {
                    count: formatExactCount(usage.cacheRead, locale),
                  })}
                />
              )}
              {usage.cacheWrite === 0 ? null : (
                <UsageRow
                  label={t('messageUsageCacheWrite')}
                  value={t('messageUsageTokens', {
                    count: formatExactCount(usage.cacheWrite, locale),
                  })}
                />
              )}
              <UsageRow
                label={t('messageUsageOutput')}
                value={t('messageUsageTokens', { count: formatExactCount(usage.output, locale) })}
              />
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}