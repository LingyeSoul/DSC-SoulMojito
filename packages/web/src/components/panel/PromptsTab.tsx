import { useState } from 'react'
import type { PromptLoreTraceEntry, PromptViewSummary } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { listPromptViews, readPromptView } from '../../services/chat/store.js'
import { formatChatTime, formatCount } from '../../utils/datetime.js'
import { IconChevronRight16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Tag } from '../base/Tag.js'
import styles from './Panel.module.css'

const ROLE_LABEL = { system: 'promptsRoleSystem', user: 'promptsRoleUser', assistant: 'promptsRoleAssistant' } as const

/** The message box, tinted by whose turn it was. */
const messageClass = {
  system: styles.message,
  user: styles.messageUser,
  assistant: styles.messageAssistant,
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

/** One recorded request: its summary line, and the full request once it is opened. */
const Record = ({ summary, active, onToggle }: RecordProps) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  // The full record is read only while it is open; a closed record sends no request at all.
  const record = useAsyncValue(
    (): ReturnType<typeof readPromptView> => readPromptView(summary.seq),
    active ? String(summary.seq) : null
  )
  return (
    <div
      className={`${styles.record} ${active ? styles.recordActive : ''}`}
      role="button"
      tabIndex={0}
      aria-expanded={active}
      data-testid="prompt-record"
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onToggle()
        }
      }}
    >
      <div className={styles.recordHead}>
        <span className={styles.recordTitle}>
          #{String(summary.seq)}
          <span className={styles.recordMeta}>{t('promptsMode')}: {summary.mode}</span>
        </span>
        <IconChevronRight16 />
        <span className={styles.recordMeta}>
          {formatChatTime(summary.at, locale)} · {t('promptsTokens', { count: formatCount(summary.promptTokens) })}
        </span>
      </div>
      {active && record.value !== null ? (
        <div className={styles.stack} data-testid="prompt-record-detail">
          {record.value.system === null || record.value.system === '' ? null : (
            <div className={styles.message}>
              <span className={styles.messageRole}>{t('promptsSystem')}</span>
              <pre className={styles.messageText}>{record.value.system}</pre>
            </div>
          )}
          <h3 className={styles.fieldLabel}>{t('promptsMessages')}</h3>
          {record.value.messages.map((message, index) => (
            <div key={index} className={messageClass[message.role]}>
              <span className={styles.messageRole}>{t(ROLE_LABEL[message.role])}</span>
              <pre className={styles.messageText}>{message.content}</pre>
            </div>
          ))}
          <h3 className={styles.fieldLabel}>{t('promptsLore')}</h3>
          {record.value.loreTrace === null || record.value.loreTrace.length === 0 ? (
            <p className={styles.empty}>{t('promptsLoreNone')}</p>
          ) : (
            <ul className={styles.tags}>
              {record.value.loreTrace.map((trace) => (
                <li key={`${trace.world}:${String(trace.uid)}`}>
                  <Tag tone="lime" onRemove={null}>
                    {traceLine(trace)}
                  </Tag>
                </li>
              ))}
            </ul>
          )}
          {record.value.warnings.length === 0 ? null : (
            <>
              <h3 className={styles.fieldLabel}>{t('promptsWarnings')}</h3>
              <ul className={styles.stack}>
                {record.value.warnings.map((warning) => (
                  <li key={warning} className={styles.empty}>
                    {warning}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : null}
      {active && record.value === null && record.error !== null ? (
        <LoadStatus error={record.error} onRetry={record.reload} />
      ) : null}
    </div>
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
      <h2 className={styles.sectionTitle}>{t('promptsTitle')}</h2>
      <p className={styles.empty}>{t('promptsHint')}</p>
      {list.value === null ? <LoadStatus error={list.error} onRetry={list.reload} /> : null}
      {list.value !== null && list.value.length === 0 ? <p className={styles.empty}>{t('promptsEmpty')}</p> : null}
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
