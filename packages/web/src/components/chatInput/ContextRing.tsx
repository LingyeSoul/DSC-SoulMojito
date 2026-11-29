import { useMemo } from 'react'
import { circle as MotionCircle } from 'motion/react-m'
import { useMotionTokens, useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import type { ChatMessageView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { selectActiveChat, useChatStore } from '../../services/chat/store.js'
import { Tooltip } from '../base/Tooltip.js'
import styles from './ContextRing.module.css'

/** A small status ring beside the model chip. */
const SIZE = 16
const STROKE = 2
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const TOKENS_PER_CHARACTER = 3.5
const EMPTY = 0
const FULL = 1
const TOKEN_FORMAT = new Intl.NumberFormat('en-US')

/** The request builder's token rule, so the same chat always yields the same number. */
const tokensOfText = (text: string): number => Math.ceil(text.length / TOKENS_PER_CHARACTER)

/** Token count of the messages a generation would see; hidden messages never reach the prompt. */
const historyTokens = (messages: readonly ChatMessageView[]): number =>
  messages.reduce((total, message) => {
    if (message.isHidden) {
      return total
    }
    return total + tokensOfText(message.text)
  }, EMPTY)

/**
 * The context lens beside the model chip: a deterministic token count of the
 * stored chat history against the configured context budget. The arc retargets
 * on Animate UI's progress spring when the history grows, and the pointer opens
 * the exact counts.
 */
export const ContextRing = () => {
  const t = useTranslate()
  const chat = useChatStore(selectActiveChat)
  const limit = useChatStore((state) => state.settings?.defaultContextTokens ?? EMPTY)
  const reduce = useShouldReduceMotion()
  const { spring, transition } = useMotionTokens()
  // The draft re-renders the composer on every keystroke; only a new chat object needs another sum.
  const used = useMemo(() => (chat === undefined ? EMPTY : historyTokens(chat.messages)), [chat])

  if (chat === undefined || limit <= EMPTY) {
    return null
  }
  const rawRatio = used / limit
  const ratio = Math.min(FULL, Math.max(EMPTY, rawRatio))
  const percent = Math.round(rawRatio * 100)
  const over = rawRatio > FULL
  const offset = CIRCUMFERENCE * (FULL - ratio)
  const value = t('contextRingValue', {
    used: TOKEN_FORMAT.format(used),
    limit: TOKEN_FORMAT.format(limit),
  })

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
        aria-valuetext={t('contextRingLabel', {
          percent,
          used: TOKEN_FORMAT.format(used),
          limit: TOKEN_FORMAT.format(limit),
        })}
        data-testid="context-ring"
        data-percent={percent}
        data-over={over}
      >
        <svg
          className={styles.gauge}
          viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
          aria-hidden="true"
        >
          <circle
            className={styles.track}
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
          />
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