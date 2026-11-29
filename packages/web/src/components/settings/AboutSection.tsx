import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { Logo } from '../base/Logo.js'
import styles from './Settings.module.css'

const REPOSITORY_URL = 'https://github.com/LingyeSoul/DSC-SoulMojito'
const AUTHOR = '泠夜Soul'

/** License notes shown under the project's own GPL statement, in reading order. */
const LICENSE_NOTES = [
  'aboutLicenseWeb',
  'aboutLicenseCore',
  'aboutLicensePi',
  'aboutLicenseSolidGlass',
  'aboutLicenseShadcn',
  'aboutLicenseFonts',
  'aboutLicenseDependencies',
] as const satisfies readonly TranslationKey[]

/** The version rspack writes into the document; null when the meta tag is absent. */
const readVersion = (): string | null =>
  document.querySelector('meta[name="application-version"]')?.getAttribute('content') ?? null

/** Where the app comes from, who made it, and the licenses it ships under. */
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
      <div className={styles.aboutMeta}>
        <div className={styles.aboutMetaRow}>
          <span className={styles.inlineHint}>{t('aboutRepository')}</span>
          <a className={styles.aboutLink} href={REPOSITORY_URL} target="_blank" rel="noreferrer">
            {REPOSITORY_URL}
          </a>
        </div>
        <div className={styles.aboutMetaRow}>
          <span className={styles.inlineHint}>{t('aboutAuthor')}</span>
          <span className={styles.inlineLabel}>{AUTHOR}</span>
        </div>
        {version === null ? null : (
          <div className={styles.aboutMetaRow}>
            <span className={styles.inlineHint}>{t('aboutVersion')}</span>
            <span className={styles.inlineLabel} data-testid="about-version">
              {version}
            </span>
          </div>
        )}
      </div>
      <section className={styles.aboutLicenses}>
        <h3 className={styles.aboutLicenseTitle}>{t('aboutLicenseTitle')}</h3>
        <p className={styles.aboutBody}>{t('aboutLicenseBody')}</p>
        <ul className={styles.aboutLicenseList}>
          {LICENSE_NOTES.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}
