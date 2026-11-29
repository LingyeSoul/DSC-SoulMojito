/** The three states of a section that reads before it can show anything. */
import { useTranslate } from '../../i18n/index.js'
import { Button } from './Button.js'
import { IconAlert16 } from './icons-extra.js'
import { Spinner } from './Spinner.js'
import styles from './LoadStatus.module.css'

interface LoadStatusProps {
  readonly error: string | null
  readonly onRetry: () => void
}

/** A spinner while loading, or the reason of a failed read with a retry; null once there is something to show. */
export const LoadStatus = ({ error, onRetry }: LoadStatusProps) => {
  const t = useTranslate()
  if (error !== null) {
    return (
      <div role="alert" className={styles.failed}>
        <IconAlert16 />
        <span>{t('loadFailed', { message: error })}</span>
        <Button variant="outlined" size="s" onClick={onRetry}>
          {t('retry')}
        </Button>
      </div>
    )
  }
  return <Spinner size={20} label={t('loading')} />
}
