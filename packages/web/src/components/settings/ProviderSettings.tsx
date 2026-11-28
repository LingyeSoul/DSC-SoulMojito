import { useTranslate } from '../../i18n/index.js'
import {
  setApiKey,
  setProviderBaseUrl,
  setProviderModel,
  useSettings,
} from '../../services/settings.js'
import styles from './Settings.module.css'

/** OpenAI-compatible endpoint settings used for every Tavern generation. */
export const ProviderSettings = () => {
  const t = useTranslate()
  const apiKey = useSettings((state) => state.apiKey) ?? ''
  const baseUrl = useSettings((state) => state.providerBaseUrl)
  const model = useSettings((state) => state.providerModel)
  return (
    <div className={styles.cell}>
      <div className={styles.apiKey}>
        <div className={styles.label}>{t('providerSettingsTitle')}</div>
        <div className={styles.fieldHint}>{t('providerSettingsHint')}</div>
        <label className={styles.field}>
          <span>{t('providerBaseUrl')}</span>
          <input
            type="url"
            data-testid="provider-base-url"
            placeholder="https://api.example.com/v1"
            autoComplete="off"
            spellCheck={false}
            value={baseUrl}
            onChange={(event) => setProviderBaseUrl(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span>{t('providerModel')}</span>
          <input
            type="text"
            data-testid="provider-model"
            placeholder="model-name"
            autoComplete="off"
            spellCheck={false}
            value={model}
            onChange={(event) => setProviderModel(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span>{t('providerApiKey')}</span>
          <input
            type="password"
            data-testid="provider-key"
            placeholder={t('providerApiKeyPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
        </label>
      </div>
    </div>
  )
}