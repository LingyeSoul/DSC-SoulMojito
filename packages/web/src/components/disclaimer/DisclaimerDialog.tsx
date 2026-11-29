import { useTranslate } from '../../i18n/index.js'
import { acceptDisclaimer, useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import styles from './DisclaimerDialog.module.css'

const POINTS = [
  'disclaimerAi',
  'disclaimerData',
  'disclaimerProvider',
  'disclaimerAssets',
] as const

/**
 * The one-time, global pre-use notice. It cannot be closed with Esc or the
 * overlay: the only way forward is the explicit accept button, remembered on
 * this browser until the disclaimer version changes.
 */
export const DisclaimerDialog = () => {
  const t = useTranslate()
  const accepted = useSettings((state) => state.disclaimerAccepted)
  if (accepted) {
    return null
  }
  return (
    <Modal
      title={t('disclaimerTitle')}
      closable={false}
      dismissible={false}
      className={styles.dialog}
      onClose={() => undefined}
      footer={
        <Button
          type="button"
          variant="primary"
          size="m"
          block={false}
          data-testid="disclaimer-accept"
          autoFocus
          onClick={acceptDisclaimer}
        >
          {t('disclaimerAccept')}
        </Button>
      }
    >
      <div className={styles.body} data-testid="disclaimer-dialog">
        <p>{t('disclaimerIntro')}</p>
        <ul className={styles.list}>
          {POINTS.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
        <p className={styles.warranty}>{t('disclaimerWarranty')}</p>
      </div>
    </Modal>
  )
}