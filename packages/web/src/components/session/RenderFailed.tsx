import { useTranslate } from '../../i18n/index.js'
import { closeChat, useChatStore } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconAlert16 } from '../base/icons-extra.js'
import styles from './RenderFailed.module.css'

interface RenderFailedProps {
  /** What was thrown while rendering; shown as it is, so it can be reported. */
  readonly error: Error
}

/**
 * Returns to the start screen of the active character and loads the page anew.
 * The chat that could not be shown stays stored; it is only not reopened by itself.
 */
const leaveOpenChat = (): void => {
  closeChat()
  window.location.reload()
}

/** Stands in for a part of the page that failed to render: says so, shows why, and offers a way back. */
export const RenderFailed = ({ error }: RenderFailedProps) => {
  const t = useTranslate()
  const chatOpen = useChatStore((state) => state.activeId !== null)
  return (
    <div className={styles.screen} role="alert" data-testid="render-failed">
      <EmptyState
        icon={<IconAlert16 />}
        title={t('renderFailedTitle')}
        description={
          <>
            {t('renderFailedBody')}
            <code className={styles.error} data-testid="render-failed-error">
              {error.message}
            </code>
          </>
        }
        actions={
          <>
            <Button
              variant="primary"
              size="m"
              data-testid="render-failed-reload"
              onClick={() => window.location.reload()}
            >
              {t('renderFailedReload')}
            </Button>
            {chatOpen ? (
              <Button variant="outlined" size="m" data-testid="render-failed-leave" onClick={leaveOpenChat}>
                {t('renderFailedLeave')}
              </Button>
            ) : null}
          </>
        }
      />
    </div>
  )
}
