import { useState } from 'react'
import clsx from 'clsx'
import type { ChatView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { setAgentMode } from '../../services/chat/store.js'
import { IconAlert16 } from '../base/icons-extra.js'
import { Spinner } from '../base/Spinner.js'
import { Toggle } from '../base/Toggle.js'
import type { PanelTab } from './panelState.js'
import styles from './Panel.module.css'

interface SessionTabProps {
  readonly chat: ChatView
  readonly replyCount: number
  readonly activeWorldsCount: number
  readonly onNavigateTab: (tab: PanelTab) => void
}

/** Per-chat generation mode and live session overview with quick navigation to linked resources. */
export const SessionTab = ({ chat, replyCount, activeWorldsCount, onNavigateTab }: SessionTabProps) => {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const variableCount = Object.keys(chat.variables).length
  const lastReply = [...chat.messages]
    .reverse()
    .find((message) => !message.isUser && !message.isSystem)
  const lastToolCount = lastReply?.tools.length ?? 0

  const toggle = async (enabled: boolean): Promise<void> => {
    setSaving(true)
    setFailed(false)
    if (!(await setAgentMode(enabled))) {
      setFailed(true)
    }
    setSaving(false)
  }

  return (
    <div className={styles.stack} data-testid="panel-session">
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('sessionTitle')}</h2>
          <span className={clsx(styles.countPill, chat.agentMode && styles.accentPill)}>
            {chat.agentMode ? t('sessionStatusActive') : t('sessionStatusStandard')}
          </span>
        </div>
        <Toggle
          checked={chat.agentMode}
          onChange={(enabled) => void toggle(enabled)}
          label={t('sessionAgentMode')}
          description={t('sessionAgentModeHint')}
          disabled={saving}
          testId="session-agent-mode"
        />
        {chat.agentMode && lastReply !== undefined ? (
          <div className={styles.statusNotice} data-testid="session-agent-tools">
            <span>
              {lastToolCount === 0
                ? t('sessionAgentNoTools')
                : t('sessionAgentTools', { count: lastToolCount })}
            </span>
          </div>
        ) : null}
        {saving ? (
          <div className={styles.statusNotice} role="status">
            <Spinner size={14} label={t('sessionSaving')} />
            <span>{t('sessionSaving')}</span>
          </div>
        ) : null}
        {failed ? (
          <div className={styles.errorBanner} role="alert">
            <IconAlert16 />
            <span>{t('sessionToggleFailed')}</span>
          </div>
        ) : null}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>{t('sessionOverviewTitle')}</h2>
        <div className={styles.metricGrid}>
          <div className={styles.metricTile}>
            <span className={styles.metricValue}>{chat.messages.length}</span>
            <span className={styles.metricLabel}>{t('sessionMetricMessages')}</span>
          </div>
          <button
            type="button"
            className={`${styles.metricTile} ${styles.metricButton}`}
            onClick={() => onNavigateTab('prompts')}
          >
            <span className={styles.metricValue}>{replyCount}</span>
            <span className={styles.metricLabel}>{t('sessionMetricReplies')}</span>
          </button>
          <button
            type="button"
            className={`${styles.metricTile} ${styles.metricButton}`}
            onClick={() => onNavigateTab('bindings')}
          >
            <span className={styles.metricValue}>{activeWorldsCount}</span>
            <span className={styles.metricLabel}>{t('sessionMetricWorlds')}</span>
          </button>
          <button
            type="button"
            className={`${styles.metricTile} ${styles.metricButton}`}
            onClick={() => onNavigateTab('dataBank')}
          >
            <span className={styles.metricValue}>{chat.dataBankIds.length}</span>
            <span className={styles.metricLabel}>{t('sessionMetricDataBank')}</span>
          </button>
          <button
            type="button"
            className={`${styles.metricTile} ${styles.metricButton}`}
            onClick={() => onNavigateTab('context')}
          >
            <span className={styles.metricValue}>{variableCount}</span>
            <span className={styles.metricLabel}>{t('sessionMetricVariables')}</span>
          </button>
          <button
            type="button"
            className={`${styles.metricTile} ${styles.metricButton}`}
            onClick={() => onNavigateTab('context')}
          >
            <span className={styles.metricValue}>{chat.memories.length}</span>
            <span className={styles.metricLabel}>{t('sessionMetricMemories')}</span>
          </button>
        </div>
      </section>
    </div>
  )
}
