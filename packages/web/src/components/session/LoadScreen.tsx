import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { EmptyState } from '../base/EmptyState.js'
import { Spinner } from '../base/Spinner.js'
import { IconAlert16 } from '../base/icons-extra.js'
import styles from './LoadScreen.module.css'

/** The workspace is being read, or could not be read and offers a retry. */
export const LoadScreen = ({ error, onRetry }: { error: string | null; onRetry: () => void }) => {
  const t = useTranslate()
  if (error === null) {
    return (
      <div className={styles.screen} role="status" aria-live="polite">
        <Spinner size={24} label={t('loading')} />
      </div>
    )
  }
  return (
    <div className={styles.screen} role="alert">
      <EmptyState
        icon={<IconAlert16 />}
        title={t('workspaceLoadFailed')}
        description={error}
        actions={
          <Button variant="outlined" size="m" data-testid="workspace-retry" onClick={onRetry}>
            {t('retry')}
          </Button>
        }
      />
    </div>
  )
}
