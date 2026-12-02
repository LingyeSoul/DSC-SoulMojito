import { useMemo } from 'react'
import { circle as MotionCircle } from 'motion/react-m'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import type { ChatMessageView } from '@dsc/contracts'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { selectActiveChat, useChatStore } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { formatCount, formatExactCount } from '../../utils/datetime.js'
import { estimateTokens } from '../../utils/tokens.js'
import { Tooltip } from '../base/Tooltip.js'
import styles from './ContextRing.module.css'

/** A small status ring beside the model chip. */
const SIZE = 16
const STROKE = 2
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const EMPTY = 0
const FULL = 1

/** Token count of the messages a generation would see; hidden messages never reach the prompt. */
const historyTokens = (messages: readonly ChatMessageView[]): number =>
  messages.reduce((total, message) => {
    if (message.isHidden) {
      return total
    }
    return total + estimateTokens(message.text.length)
  }, EMPTY)

interface SessionCache {
  readonly cacheRead: number
  readonly uncachedInput: number
}

/** Provider-reported prompt tokens across the selected swipes; null before any reply recorded usage. */
const sessionCache = (messages: readonly ChatMessageView[]): SessionCache | null => {
  let cacheRead = EMPTY
  let uncachedInput = EMPTY
  let recorded = false
  for (const message of messages) {
    const usage = message.usage
    if (usage === null) {
      continue
    }
    recorded = true
    cacheRead += usage.cacheRead
    uncachedInput += usage.input
  }
  return recorded ? { cacheRead, uncachedInput } : null
}

/**
 * The context lens beside the model chip: a deterministic token count of the
 * stored chat history against the configured context budget. The arc retargets
 * on Animate UI's progress spring when the history grows, and the pointer opens
 * the exact counts.
 */
export const ContextRing = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  const chat = useChatStore(selectActiveChat)
  const limit = useChatStore((state) => state.settings?.defaultContextTokens ?? EMPTY)
  const reduce = useShouldReduceMotion()
  const { spring, transition } = useMotionTokens()
  // The draft re-renders the composer on every keystroke; only a new chat object needs another sum.
  const used = useMemo(() => (chat === undefined ? EMPTY : historyTokens(chat.messages)), [chat])
  const cache = useMemo(() => (chat === undefined ? null : sessionCache(chat.messages)), [chat])

  // On phones the tooltip is unavailable, so the bare ring reads as an
  // unexplained circle; the Context tab carries the same numbers there.
  if (isMobile || chat === undefined || limit <= EMPTY) {
    return null
  }
  const rawRatio = used / limit
  const ratio = Math.min(FULL, Math.max(EMPTY, rawRatio))
  const percent = Math.round(rawRatio * 100)
  const over = rawRatio > FULL
  const offset = CIRCUMFERENCE * (FULL - ratio)
  const value = t('contextRingValue', {
    used: formatExactCount(used, locale),
    limit: formatExactCount(limit, locale),
  })
  const cachePrompt = cache === null ? EMPTY : cache.cacheRead + cache.uncachedInput
  const cachePercent =
    cache === null || cachePrompt === EMPTY ? null : (cache.cacheRead / cachePrompt) * 100
  const cacheLabel =
    cachePercent === null
      ? null
      : `${Number.isInteger(cachePercent) ? String(cachePercent) : cachePercent.toFixed(1)}%`

  return (
    <Tooltip
      placement="top"
      content={
        <span className={styles.tip}>
          <span className={styles.tipHead}>
            <span className={styles.tipTitle}>{t('contextRing')}</span>
            <span className={styles.tipPercent} data-over={over}>
              {`${String(percent)}%`}
            </span>
          </span>
          <span className={styles.tipValue}>{value}</span>
          {cache === null || cacheLabel === null ? null : (
            <span className={styles.tipSection}>
              <span className={styles.tipHead}>
                <span className={styles.tipTitle}>{t('contextCacheHit')}</span>
                <span className={styles.tipPercent}>{cacheLabel}</span>
              </span>
              <span className={styles.tipValue}>
                {t('contextCacheSummary', {
                  cached: formatCount(cache.cacheRead),
                  uncached: formatCount(cache.uncachedInput),
                })}
              </span>
            </span>
          )}
        </span>
      }
    >
      <span
        className={styles.ring}
        role="meter"
        aria-label={t('contextRing')}
        aria-valuemin={EMPTY}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={
          cacheLabel === null
            ? t('contextRingLabel', {
                percent,
                used: formatExactCount(used, locale),
                limit: formatExactCount(limit, locale),
              })
            : `${t('contextRingLabel', {
                percent,
                used: formatExactCount(used, locale),
                limit: formatExactCount(limit, locale),
              })} · ${t('contextCacheHit')} ${cacheLabel}`
        }
        data-testid="context-ring"
        data-percent={percent}
        data-over={over}
      >
        <svg
          className={styles.gauge}
          viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
          aria-hidden="true"
        >
          <circle className={styles.track} cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} />
          <MotionCircle
            className={styles.arc}
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            strokeDasharray={CIRCUMFERENCE}
            initial={false}
            animate={{ strokeDashoffset: offset }}
            transition={reduce ? transition.instant : spring.progress}
          />
        </svg>
      </span>
    </Tooltip>
  )
}
