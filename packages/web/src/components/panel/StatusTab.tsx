import { useTranslate } from '../../i18n/index.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { StatusContent } from '../chat/StatusContent.js'
import { useChatStatus } from '../chat/useChatStatus.js'
import styles from './Panel.module.css'

interface StatusTabProps {
  readonly character: string
  readonly chatId: string
  readonly refreshKey: number
}

/** The chat's MVU status as the second side-panel tab. */
export const StatusTab = ({ character, chatId, refreshKey }: StatusTabProps) => {
  const t = useTranslate()
  const status = useChatStatus(character, chatId, refreshKey)
  return (
    <div className={styles.statusTab} data-testid="status-tab">
      {status.loadError !== null ? (
        <LoadStatus error={status.loadError} onRetry={status.reload} />
      ) : status.value === null ? (
        <LoadStatus error={null} onRetry={status.reload} />
      ) : status.value.html === null && status.value.error === null ? (
        <p className={styles.empty} data-testid="status-tab-empty">
          {t('panelStatusEmpty')}
        </p>
      ) : (
        <StatusContent status={status} testIdPrefix="status-tab" />
      )}
    </div>
  )
}