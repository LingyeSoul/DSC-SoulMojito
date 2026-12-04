import { useEffect } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useIsMobile } from '../../app/viewport.js'
import { selectActiveRun, useChatStore } from '../../services/chat/store.js'
import type { ChatRun } from '../../services/chat/store.js'
import { formatCount } from '../../utils/datetime.js'
import { estimateTokens } from '../../utils/tokens.js'
import { Tooltip } from '../base/Tooltip.js'
import styles from './OutputSpeed.module.css'

/** Below this window the average swings too much to read; the readout appears once it settles. */
const MIN_SAMPLE_MS = 600
/** Whole tokens per second read cleaner than a decimal once the number is large. */
const WHOLE_FROM = 100

interface SpeedSample {
  readonly speed: string
  readonly tokens: number
  readonly seconds: number
}

/** The newest sample of each chat, so a finished reply keeps showing how fast it was generated. */
const lastSpeeds = new Map<string, SpeedSample>()

/**
 * The run's own tokens per second over the window from its first output token
 * to its newest one, so prompt processing and the wait for the first token are
 * excluded. Reasoning counts as output, which keeps the readout alive through
 * thinking and tool calls. Token count is the same text-length estimate the
 * ring uses; providers report the real count only when the reply finishes.
 */
const sampleOf = (run: ChatRun): SpeedSample | null => {
  if (run.firstTokenAt === null || run.lastTokenAt === null) {
    return null
  }
  const tokens = estimateTokens(run.outputChars)
  const elapsedMs = run.lastTokenAt - run.firstTokenAt
  // One token has no interval to measure, and a very short window is all noise.
  if (tokens < 2 || elapsedMs < MIN_SAMPLE_MS) {
    return null
  }
  const seconds = elapsedMs / 1000
  const rate = (tokens - 1) / seconds
  const speed = rate >= WHOLE_FROM ? String(Math.round(rate)) : rate.toFixed(1)
  return { speed, tokens, seconds }
}

/** The live inference speed beside the context ring; after the run it keeps the last reading. */
export const OutputSpeed = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const sessionId = useChatStore((state) => state.activeId)
  const run = useChatStore(selectActiveRun)
  const live = run === undefined ? null : sampleOf(run)
  // Once a chat has a reading it stays: a fresh turn keeps the old one until its own window settles.
  const shown = live ?? (sessionId === null ? null : (lastSpeeds.get(sessionId) ?? null))

  useEffect(() => {
    if (live !== null && sessionId !== null) {
      lastSpeeds.set(sessionId, live)
    }
  }, [live, sessionId])

  if (shown === null) {
    return null
  }
  const label = t('outputSpeedValue', { speed: shown.speed })

  const readout = (
    <span className={styles.speed} data-testid="output-speed">
      {label}
    </span>
  )
  // The detail needs a pointer; on a phone the number stands on its own.
  if (isMobile) {
    return readout
  }

  return (
    <Tooltip
      placement="top"
      content={
        <span className={styles.tip}>
          <span className={styles.tipHead}>
            <span className={styles.tipTitle}>{t('outputSpeed')}</span>
            <span className={styles.tipValue}>{label}</span>
          </span>
          <span className={styles.tipSummary}>
            {t('outputSpeedSummary', {
              tokens: formatCount(shown.tokens),
              seconds: shown.seconds.toFixed(1),
            })}
          </span>
          <span className={styles.tipHint}>{t('outputSpeedHint')}</span>
        </span>
      }
    >
      {readout}
    </Tooltip>
  )
}
