import { useState } from 'react'
import clsx from 'clsx'
import type { PromptLoreTraceEntry, PromptViewSummary } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { listPromptViews, readPromptView } from '../../services/chat/store.js'
import { formatChatTime, formatCount } from '../../utils/datetime.js'
import { IconAlert16, IconChevronRight16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Tag } from '../base/Tag.js'
import { CopyAction } from './CopyAction.js'
import styles from './Panel.module.css'

const ROLE_LABEL = { system: 'promptsRoleSystem', user: 'promptsRoleUser', assistant: 'promptsRoleAssistant' } as const

/** The message box, tinted by whose turn it was. */
const messageClass = {
  system: styles.message,
  user: `${styles.message} ${styles.messageUser}`,
  assistant: `${styles.message} ${styles.messageAssistant}`,
} as const

/** A world info entry as the trace names it: its title, else its uid, and what made it fire. */
const traceLine = (trace: PromptLoreTraceEntry): string => {
  const name = trace.name === '' ? `#${String(trace.uid)}` : trace.name
  const why = trace.matchedKeys.join(', ') || trace.reason
  return `${name} · ${why}`
}

interface RecordProps {
  readonly summary: PromptViewSummary
  readonly active: boolean
  readonly onToggle: () => void
}

/** One recorded request: header button expands/collapses; detail body stays selectable for copying. */
const Record = ({ summary, active, onToggle }: RecordProps) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  // The full record is read only while it is open; a closed record sends no request at all.
  const record = useAsyncValue(
    (): ReturnType<typeof readPromptView> => readPromptView(summary.seq),
    active ? String(summary.seq) : null
  )
  return (
    <article
      className={clsx(styles.record, active && styles.recordActive)}
      data-testid="prompt-record"
    >
      <button
        type="button"
        className={styles.recordTrigger}
        aria-expanded={active}
        onClick={onToggle}
      >
        <div className={styles.recordHeadRow}>
          <span className={styles.recordTitle}>
            <span>#{String(summary.seq)}</span>
            <span className={styles.countPill}>{summary.mode}</span>
          </span>
          <span className={clsx(styles.recordChevron, active && styles.recordChevronOpen)} aria-hidden="true">
            <IconChevronRight16 />
          </span>
        </div>
        <span className={styles.recordMeta}>
          {formatChatTime(summary.at, locale)} · {t('promptsTokens', { count: formatCount(summary.promptTokens) })}
        </span>
      </button>
      {active && record.value !== null ? (
        <div className={styles.recordDetail} data-testid="prompt-record-detail">
          {record.value.system === null || record.value.system === '' ? null : (
            <div className={styles.message}>
              <div className={styles.messageHeader}>
                <span className={styles.messageRole}>{t('promptsSystem')}</span>
                <CopyAction text={record.value.system} ariaLabel={`${t('panelCopy')} ${t('promptsSystem')}`} />
              </div>
              <pre className={styles.messageText}>{record.value.system}</pre>
            </div>
          )}
          <h3 className={styles.fieldLabel}>{t('promptsMessages')}</h3>
          <div className={styles.stackTight}>
            {record.value.messages.map((message, index) => (
              <div key={index} className={messageClass[message.role]}>
                <div className={styles.messageHeader}>
                  <span className={styles.messageRole}>{t(ROLE_LABEL[message.role])}</span>
                  <CopyAction text={message.content} ariaLabel={`${t('panelCopy')} ${t(ROLE_LABEL[message.role])}`} />
                </div>
                <pre className={styles.messageText}>{message.content}</pre>
              </div>
            ))}
          </div>
          <h3 className={styles.fieldLabel}>{t('promptsLore')}</h3>
          {record.value.loreTrace === null || record.value.loreTrace.length === 0 ? (
            <p className={styles.empty}>{t('promptsLoreNone')}</p>
          ) : (
            <ul className={styles.tags}>
              {record.value.loreTrace.map((trace) => (
                <li key={`${trace.world}:${String(trace.uid)}`}>
                  <Tag tone="mint" onRemove={null}>
                    {traceLine(trace)}
                  </Tag>
                </li>
              ))}
            </ul>
          )}
          {record.value.warnings.length === 0 ? null : (
            <div className={styles.warnBanner} role="status">
              <div className={styles.cardHeaderGroup}>
                <IconAlert16 />
                <h3 className={styles.fieldLabel}>{t('promptsWarnings')}</h3>
              </div>
              <ul className={styles.warnList}>
                {record.value.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}
      {active && record.value === null && record.error === null ? (
        <div className={styles.recordDetail}>
          <LoadStatus error={null} onRetry={record.reload} />
        </div>
      ) : null}
      {active && record.value === null && record.error !== null ? (
        <div className={styles.recordDetail}>
          <LoadStatus error={record.error} onRetry={record.reload} />
        </div>
      ) : null}
    </article>
  )
}

interface PromptsTabProps {
  /** How many replies this chat has; each new one means a new recorded request to list. */
  readonly replyCount: number
}

/** The requests the model received for this chat, newest first, each one expandable to the exact messages. */
export const PromptsTab = ({ replyCount }: PromptsTabProps) => {
  const t = useTranslate()
  // The list is read again whenever a reply lands, so a record never lags behind the transcript.
  const list = useAsyncValue(listPromptViews, String(replyCount))
  const [openSeq, setOpenSeq] = useState<number | null>(null)
  return (
    <div className={styles.stack} data-testid="panel-prompts">
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('promptsTitle')}</h2>
          {list.value !== null && list.value.length > 0 ? (
            <span className={styles.countPill}>{list.value.length}</span>
          ) : null}
        </div>
        <p className={styles.empty}>{t('promptsHint')}</p>
        {list.value === null ? <LoadStatus error={list.error} onRetry={list.reload} /> : null}
        {list.value !== null && list.value.length === 0 ? <p className={styles.empty}>{t('promptsEmpty')}</p> : null}
      </section>
      {[...(list.value ?? [])].reverse().map((summary) => (
        <Record
          key={summary.seq}
          summary={summary}
          active={openSeq === summary.seq}
          onToggle={() => setOpenSeq(openSeq === summary.seq ? null : summary.seq)}
        />
      ))}
    </div>
  )
}
