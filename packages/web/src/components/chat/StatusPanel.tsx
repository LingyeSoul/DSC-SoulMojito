import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { IconChevronDown16, IconGauge16 } from '../base/icons-extra.js'
import { StatusContent } from './StatusContent.js'
import { useChatStatus } from './useChatStatus.js'
import styles from './StatusPanel.module.css'

interface StatusPanelProps {
  readonly character: string
  readonly chatId: string
  /** Changes after every stored floor, when MVU variables may have moved. */
  readonly refreshKey: number
}

/** Card-authored status template, rendered as inert output in a Solid Glass disclosure. */
export const StatusPanel = ({ character, chatId, refreshKey }: StatusPanelProps) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const status = useChatStatus(character, chatId, refreshKey)
  const value = status.value
  if (value === null || (value.html === null && value.error === null)) {
    return null
  }
  return (
    <details className={styles.panel} open={!isMobile} data-testid="status-panel">
      <summary className={styles.summary}>
        <span className={styles.icon} aria-hidden="true">
          <IconGauge16 />
        </span>
        <span className={styles.title}>{t('statusPanel')}</span>
        {status.dossier === null || status.dossier.summary === null ? null : (
          <span className={styles.summaryHint}>{status.dossier.summary}</span>
        )}
        <span className={styles.chevron} aria-hidden="true">
          <IconChevronDown16 />
        </span>
      </summary>
      <div className={styles.body}>
        <StatusContent status={status} testIdPrefix="status-panel" />
      </div>
    </details>
  )
}