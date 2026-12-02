import { useTheme } from '../../app/theme.js'
import { useTranslate } from '../../i18n/index.js'
import type { ChatStatusModel } from './useChatStatus.js'
import { StatusDossierView } from './StatusDossierView.js'
import styles from './StatusPanel.module.css'

export type StatusTestIdPrefix = 'status-panel' | 'status-tab'

interface StatusContentProps {
  readonly status: ChatStatusModel
  readonly testIdPrefix: StatusTestIdPrefix
}

const statusDocument = (html: string, dark: boolean): string => `<!doctype html>
<html><head><meta charset="utf-8"><style>
:root { color-scheme: ${dark ? 'dark' : 'light'}; }
html, body { margin: 0; background: transparent; }
body { color: CanvasText; font: 13px/1.55 system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; overflow-wrap: anywhere; }
img, video, canvas { max-width: 100%; height: auto; }
a { color: LinkText; }
</style></head><body>${html}</body></html>`

/** One rendered status template: dossier, inert HTML frame, or the untouched terminal text. */
export const StatusContent = ({ status, testIdPrefix }: StatusContentProps) => {
  const t = useTranslate()
  const theme = useTheme()
  const value = status.value
  if (value === null) {
    return null
  }
  if (value.html === null) {
    if (value.error === null) {
      return null
    }
    return (
      <p className={styles.error} data-testid={`${testIdPrefix}-error`}>
        {t('statusPanelError')} — {value.error}
      </p>
    )
  }
  if (status.marksUp) {
    return (
      <iframe
        className={styles.frame}
        title={t('statusPanel')}
        sandbox=""
        srcDoc={statusDocument(value.html, theme === 'dark')}
      />
    )
  }
  if (status.dossier !== null) {
    return <StatusDossierView dossier={status.dossier} />
  }
  return (
    <pre className={styles.text} data-testid={`${testIdPrefix}-text`}>
      {value.html}
    </pre>
  )
}