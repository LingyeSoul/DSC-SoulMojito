import { useState } from 'react'
import type { OpenAiCompatibleEndpoint } from '@dsc/contracts'
import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
  isHttpUrl,
  keyNeededForNewOrigin,
  readProfileKey,
  saveProfile,
  type ProviderProfile,
  type ProviderProfileInput,
} from '../../services/provider.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { NumberField } from '../base/NumberField.js'
import { TextField } from '../base/TextField.js'
import { TokenLengthField } from '../base/TokenLengthField.js'
import { Spinner } from '../base/Spinner.js'
import { showToast } from '../base/toastState.js'
import { reportError } from '../../services/chat/report.js'
import styles from './Settings.module.css'

const TEMPERATURE_MIN = 0
const TEMPERATURE_MAX = 2
const MAX_TOKENS_MIN = 1
const MAX_TOKENS_LIMIT = 131072
const NAME_MAX_LENGTH = 80
const URL_MAX_LENGTH = 2048
const MODEL_MAX_LENGTH = 200
const KEY_MAX_LENGTH = 4096

/** One message per field; null wherever the field can be saved. */
type ProfileErrors = {
  readonly name: string | null
  readonly baseUrl: string | null
  readonly model: string | null
  readonly apiKey: string | null
  readonly temperature: string | null
  readonly maxTokens: string | null
}

const NO_ERRORS: ProfileErrors = {
  name: null,
  baseUrl: null,
  model: null,
  apiKey: null,
  temperature: null,
  maxTokens: null,
}

type Translate = ReturnType<typeof useTranslate>

/** The form's values: the service's input, except that a cleared number field stays empty instead of taking a default. */
type ProfileFormValues = Readonly<{
  name: string
  baseUrl: string
  model: string
  temperature: number | null
  maxTokens: number | null
}>

const newValues: ProfileFormValues = {
  name: '',
  baseUrl: '',
  model: '',
  temperature: DEFAULT_TEMPERATURE,
  maxTokens: DEFAULT_MAX_TOKENS,
}

/** The form values of a profile; a null profile starts a new one. */
const valuesOf = (profile: ProviderProfile | null): ProfileFormValues =>
  profile === null
    ? newValues
    : {
        name: profile.name,
        baseUrl: profile.baseUrl,
        model: profile.model,
        temperature: profile.temperature,
        maxTokens: profile.maxTokens,
      }

/** The values as the service takes them. Reached only past validation, which reports an empty number field. */
const toInput = (values: ProfileFormValues): ProviderProfileInput => {
  if (values.temperature === null || values.maxTokens === null) {
    throw new Error('Provider form: the temperature or the max reply length is empty')
  }
  return {
    name: values.name.trim(),
    baseUrl: values.baseUrl.trim(),
    model: values.model.trim(),
    temperature: values.temperature,
    maxTokens: values.maxTokens,
  }
}

const inRange = (value: number, min: number, max: number): boolean => value >= min && value <= max

/** What a model-list request needs: a usable address and the key that may be sent to it. */
const endpointErrors = (
  values: ProfileFormValues,
  keyMissing: boolean,
  t: Translate
): Pick<ProfileErrors, 'baseUrl' | 'apiKey'> => ({
  baseUrl: isHttpUrl(values.baseUrl.trim()) ? null : t('modelsInvalidUrl'),
  apiKey: keyMissing ? t('modelsKeyForNewHost') : null,
})

/** Field-level messages of the form; null everywhere when it can be saved. */
const validate = (values: ProfileFormValues, keyMissing: boolean, t: Translate): ProfileErrors => ({
  name: values.name.trim() === '' ? t('modelsInvalidName') : null,
  ...endpointErrors(values, keyMissing, t),
  model: values.model.trim() === '' ? t('modelsInvalidModel') : null,
  temperature:
    values.temperature !== null && inRange(values.temperature, TEMPERATURE_MIN, TEMPERATURE_MAX)
      ? null
      : t('modelsInvalidTemperature'),
  maxTokens:
    values.maxTokens !== null &&
    Number.isInteger(values.maxTokens) &&
    inRange(values.maxTokens, MAX_TOKENS_MIN, MAX_TOKENS_LIMIT)
      ? null
      : t('modelsInvalidMaxTokens'),
})

const hasError = (errors: Readonly<Record<string, string | null>>): boolean =>
  Object.values(errors).some((message) => message !== null)

interface ProfileFormProps {
  readonly profile: ProviderProfile | null
  readonly onSaved: () => void
  readonly onCancel: () => void
}

/** The form of one service: endpoint, model, key and the sampling values a preset does not set. */
export const ProfileForm = ({ profile, onSaved, onCancel }: ProfileFormProps) => {
  const t = useTranslate()
  const [values, setValues] = useState<ProfileFormValues>(() => valuesOf(profile))
  const [apiKey, setApiKey] = useState('')
  const [errors, setErrors] = useState<ProfileErrors>(NO_ERRORS)
  const [models, setModels] = useState<readonly string[]>([])
  const [probing, setProbing] = useState(false)
  const [tokenDraftInvalid, setTokenDraftInvalid] = useState(false)

  const set = <K extends keyof ProfileFormValues>(key: K, value: ProfileFormValues[K]): void => {
    setValues((current) => ({ ...current, [key]: value }))
  }

  const storedKey = profile === null ? '' : readProfileKey(profile.id)
  // The stored key belongs to the host it was saved for. Once the endpoint points at another
  // host, nothing sends it there: the form asks for the key of the new host instead.
  const keyMissing = keyNeededForNewOrigin(profile, values.baseUrl, apiKey, storedKey)

  const fetchModels = async (): Promise<void> => {
    // Listing needs the endpoint, not a chosen model: the list is what the user picks the model from.
    const found = endpointErrors(values, keyMissing, t)
    setErrors({ ...NO_ERRORS, ...found })
    if (hasError(found)) {
      return
    }
    const endpoint: OpenAiCompatibleEndpoint = {
      kind: 'openai-compatible',
      baseUrl: values.baseUrl.trim(),
      apiKey: apiKey !== '' ? apiKey : storedKey,
    }
    setProbing(true)
    setModels([])
    try {
      const result = await tavernRpc.call('provider.models', { endpoint })
      setModels(result.models)
      if (result.models.length === 0) {
        showToast(t('modelsFetchEmpty'))
      }
    } catch (error) {
      reportError('actionFetchModels', error)
    } finally {
      setProbing(false)
    }
  }
  const submit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const found = validate(values, keyMissing, t)
    setErrors(found)
    if (hasError(found)) {
      return
    }
    try {
      saveProfile(profile === null ? null : profile.id, toInput(values), apiKey)
      showToast(t('modelsSaved'))
      onSaved()
    } catch (error) {
      reportError('actionSaveModels', error)
    }
  }

  return (
    <form className={styles.form} data-testid="model-profile-form" onSubmit={submit}>
      <TextField
        value={values.name}
        onChange={(value) => set('name', value)}
        label={t('modelsName')}
        hint={null}
        error={errors.name}
        placeholder={t('modelsNamePlaceholder')}
        type="text"
        name="name"
        autoComplete="off"
        disabled={false}
        testId="model-name"
        maxLength={NAME_MAX_LENGTH}
      />
      <TextField
        value={values.baseUrl}
        onChange={(value) => {
          set('baseUrl', value)
          // A list from the previous endpoint must not stay pickable for this one.
          setModels([])
        }}
        label={t('modelsBaseUrl')}
        hint={t('modelsBaseUrlHint')}
        error={errors.baseUrl}
        placeholder="https://"
        type="url"
        name="baseUrl"
        autoComplete="off"
        disabled={false}
        testId="model-base-url"
        maxLength={URL_MAX_LENGTH}
      />
      <div className={styles.formWide}>
        <TextField
          value={values.model}
          onChange={(value) => set('model', value)}
          label={t('modelsModel')}
          hint={t('modelsModelHint')}
          error={errors.model}
          placeholder={t('modelsModelPlaceholder')}
          type="text"
          name="model"
          autoComplete="off"
          disabled={false}
          testId="model-model"
          maxLength={MODEL_MAX_LENGTH}
        />
      </div>
      {models.length === 0 ? null : (
        <div className={`${styles.actions} ${styles.formWide}`} data-testid="model-list">
          {models.map((model) => (
            <Button
              key={model}
              variant="outlined"
              size="s"
              onClick={() => set('model', model)}
            >
              {model}
            </Button>
          ))}
        </div>
      )}
      <div className={styles.formWide}>
        <TextField
          value={apiKey}
          onChange={setApiKey}
          label={t('modelsApiKey')}
          hint={
            profile === null
              ? t('modelsApiKeyHint')
              : keyMissing
                ? t('modelsKeyForNewHost')
                : t('modelsApiKeyKept')
          }
          error={errors.apiKey}
          placeholder="sk-…"
          type="password"
          autoComplete="new-password"
          disabled={false}
          name="apiKey"
          testId="model-api-key"
          maxLength={KEY_MAX_LENGTH}
        />
      </div>
      <NumberField
        value={values.temperature}
        onChange={(value) => set('temperature', value)}
        label={t('modelsTemperature')}
        hint={null}
        error={errors.temperature}
        min={TEMPERATURE_MIN}
        max={TEMPERATURE_MAX}
        step={0.1}
        disabled={false}
        testId="model-temperature"
      />
      <TokenLengthField
        value={values.maxTokens}
        onCommit={(value) => {
          set('maxTokens', value)
          setErrors((current) => ({ ...current, maxTokens: null }))
          return true
        }}
        label={t('modelsMaxTokens')}
        hint={t('tokenLengthHint')}
        error={errors.maxTokens}
        min={MAX_TOKENS_MIN}
        max={MAX_TOKENS_LIMIT}
        disabled={false}
        testId="model-max-tokens"
        onValidityChange={(valid) => setTokenDraftInvalid(!valid)}
      />
      <div className={`${styles.actions} ${styles.formWide}`}>
        <Button
          type="button"
          variant="primary"
          size="m"
          block={false}
          data-testid="model-fetch"
          onClick={() => void fetchModels()}
          disabled={probing}
        >
          {probing ? <Spinner size={14} label={t('modelsFetching')} /> : null}
          {probing ? t('modelsFetching') : t('modelsFetch')}
        </Button>
        <Button type="submit" variant="primary" size="m" block={false} disabled={tokenDraftInvalid}>
          {t('modelsSave')}
        </Button>
        <Button type="button" variant="outlined" size="m" block={false} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  )
}
