import { useTranslate } from '../../i18n/index.js'
import { Logo } from '../base/Logo.js'
import styles from './Settings.module.css'

/** The version rspack writes into the document; null when the meta tag is absent. */
const readVersion = (): string | null =>
  document.querySelector('meta[name="application-version"]')?.getAttribute('content') ?? null

/** Where the app comes from and where its data lives. */
export const AboutSection = () => {
  const t = useTranslate()
  const version = readVersion()
  return (
    <div className={styles.stack}>
      <div className={styles.brand}>
        <Logo size={44} />
        <div className={styles.brandText}>
          <span className={styles.brandName}>{t('appName')}</span>
          <span className={styles.inlineHint}>{t('aboutTagline')}</span>
        </div>
      </div>
      <p className={styles.aboutBody}>{t('aboutBody')}</p>
      {version === null ? null : (
        <div className={styles.inline}>
          <span className={styles.inlineHint}>{t('aboutVersion')}</span>
          <span className={styles.inlineLabel} data-testid="about-version">
            {version}
          </span>
        </div>
      )}
    </div>
  )
}
