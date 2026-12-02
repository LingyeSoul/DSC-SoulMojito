import type { ChatStatusView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import styles from './StatusPanel.module.css'

interface StatusPanelProps {
  readonly character: string
  readonly chatId: string
  /** Changes after every stored floor, when MVU variables may have moved. */
  readonly refreshKey: number
}

/** Card-authored status template, rendered as inert HTML in a no-script iframe. */
export const StatusPanel = ({ character, chatId, refreshKey }: StatusPanelProps) => {
  const t = useTranslate()
  const status = useAsyncValue<ChatStatusView>(
    () => tavernRpc.call('chat.status', { character, chatId }),
    `${character}\u0000${chatId}\u0000${String(refreshKey)}`
  )
  if (status.value === null) {
    return null
  }
  if (status.value.html === null) {
    return status.value.error === null ? null : (
      <p className={styles.error} data-testid="status-panel-error">
        {t('statusPanelError')} — {status.value.error}
      </p>
    )
  }
  return (
    <details className={styles.panel} open data-testid="status-panel">
      <summary className={styles.summary}>{t('statusPanel')}</summary>
      <iframe
        className={styles.frame}
        title={t('statusPanel')}
        sandbox=""
        srcDoc={status.value.html}
      />
    </details>
  )
}