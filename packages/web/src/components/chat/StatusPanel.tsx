import type { ChatStatusView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTheme } from '../../app/theme.js'
import { useTranslate } from '../../i18n/index.js'
import { IconChevronDown16, IconGauge16 } from '../base/icons-extra.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import styles from './StatusPanel.module.css'

interface StatusPanelProps {
  readonly character: string
  readonly chatId: string
  /** Changes after every stored floor, when MVU variables may have moved. */
  readonly refreshKey: number
}

/** Card-authored HTML stays in the no-script frame; plain text keeps its monospace layout. */
const HTML_TAG = /<\/?[a-z][^>]*>/i

const statusDocument = (html: string, dark: boolean): string => `<!doctype html>
<html><head><meta charset="utf-8"><style>
:root { color-scheme: ${dark ? 'dark' : 'light'}; }
html, body { margin: 0; background: transparent; }
body { color: CanvasText; font: 13px/1.55 system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; overflow-wrap: anywhere; }
img, video, canvas { max-width: 100%; height: auto; }
a { color: LinkText; }
</style></head><body>${html}</body></html>`

/** Card-authored status template, rendered as inert output in a Solid Glass disclosure. */
export const StatusPanel = ({ character, chatId, refreshKey }: StatusPanelProps) => {
  const t = useTranslate()
  const theme = useTheme()
  const status = useAsyncValue<ChatStatusView>(
    () => tavernRpc.call('chat.status', { character, chatId }),
    `${character}\u0000${chatId}\u0000${String(refreshKey)}`
  )
  if (status.value === null) {
    return null
  }
  const html = status.value.html
  if (html === null && status.value.error === null) {
    return null
  }
  return (
    <details className={styles.panel} open data-testid="status-panel">
      <summary className={styles.summary}>
        <span className={styles.icon} aria-hidden="true">
          <IconGauge16 />
        </span>
        <span className={styles.title}>{t('statusPanel')}</span>
        <span className={styles.chevron} aria-hidden="true">
          <IconChevronDown16 />
        </span>
      </summary>
      <div className={styles.body}>
        {html === null ? (
          <p className={styles.error} data-testid="status-panel-error">
            {t('statusPanelError')} — {status.value.error}
          </p>
        ) : HTML_TAG.test(html) ? (
          <iframe
            className={styles.frame}
            title={t('statusPanel')}
            sandbox=""
            srcDoc={statusDocument(html, theme === 'dark')}
          />
        ) : (
          <pre className={styles.text} data-testid="status-panel-text">{html}</pre>
        )}
      </div>
    </details>
  )
}