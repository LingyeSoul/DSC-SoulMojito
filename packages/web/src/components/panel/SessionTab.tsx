import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { setAgentMode } from '../../services/chat/store.js'
import { Toggle } from '../base/Toggle.js'
import styles from './Panel.module.css'

interface SessionTabProps {
  /** The chat as stored; the toggle shows this and only changes once the stored chat says so. */
  readonly agentMode: boolean
}

/** Per-chat generation mode: the plain ST completion, or the managed Agent with chat tools. */
export const SessionTab = ({ agentMode }: SessionTabProps) => {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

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
      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>{t('sessionTitle')}</h2>
        <Toggle
          checked={agentMode}
          onChange={(enabled) => void toggle(enabled)}
          label={t('sessionAgentMode')}
          description={t('sessionAgentModeHint')}
          disabled={saving}
          testId="session-agent-mode"
        />
        {saving ? (
          <p className={styles.empty} role="status">
            {t('sessionSaving')}
          </p>
        ) : null}
        {failed ? (
          <p className={styles.empty} role="alert">
            {t('sessionToggleFailed')}
          </p>
        ) : null}
      </section>
    </div>
  )
}