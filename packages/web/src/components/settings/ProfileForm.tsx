import { useState, type FormEvent } from 'react'
import type { OpenAiCompatibleEndpoint } from '@dsc/contracts'
import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
  isHttpUrl,
  keyNeededForNewOrigin,
  readProfileKey,
  saveProfile,
  type ProviderModel,
  type ProviderProfile,
  type ProviderProfileInput,
} from '../../services/provider.js'
import { matchModel } from '../../services/modelCatalog.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import {
  useTranslate,
  type TranslationKey,
  type TranslationParams,
} from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { NumberField } from '../base/NumberField.js'
import { SearchField } from '../base/SearchField.js'
import { TextField } from '../base/TextField.js'
import { TokenLengthField } from '../base/TokenLengthField.js'
import { Spinner } from '../base/Spinner.js'
import { showToast } from '../base/toastState.js'
import { IconCheckOutline16 } from '../base/icons.js'
import { reportError } from '../../services/chat/report.js'
import { ModelParamsCard } from './ModelParamsCard.js'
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

type Translate = (key: TranslationKey, params?: TranslationParams) => string

/** The scalar fields; selected models live beside them so a model can be added before saving. */
type ProfileFormValues = Readonly<{
  name: string
  baseUrl: string
  temperature: number | null
  maxTokens: number | null
}>

const newValues: ProfileFormValues = {
  name: '',
  baseUrl: '',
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
        temperature: profile.temperature,
        maxTokens: profile.maxTokens,
      }

/** The values as the service takes them. Reached only past validation, which reports an empty number field. */
const toInput = (values: ProfileFormValues, models: readonly ProviderModel[]): ProviderProfileInput => {
  if (values.temperature === null || values.maxTokens === null) {
    throw new Error('Provider form: the temperature or the max reply length is empty')
  }
  return {
    name: values.name.trim(),
    baseUrl: values.baseUrl.trim(),
    temperature: values.temperature,
    maxTokens: values.maxTokens,
    models,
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
const validate = (
  values: ProfileFormValues,
  modelCount: number,
  keyMissing: boolean,
  t: Translate
): ProfileErrors => ({
  name: values.name.trim() === '' ? t('modelsInvalidName') : null,
  ...endpointErrors(values, keyMissing, t),
  model: modelCount === 0 ? t('modelsNoModels') : null,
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

/** The form of one service: endpoint, its models, key and the sampling defaults. */
export const ProfileForm = ({ profile, onSaved, onCancel }: ProfileFormProps) => {
  const t = useTranslate()
  const [values, setValues] = useState<ProfileFormValues>(() => valuesOf(profile))
  const [selectedModels, setSelectedModels] = useState<readonly ProviderModel[]>(
    () => profile?.models ?? []
  )
  const [modelInput, setModelInput] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [errors, setErrors] = useState<ProfileErrors>(NO_ERRORS)
  const [fetchedModels, setFetchedModels] = useState<readonly string[]>([])
  const [query, setQuery] = useState('')
  const [probing, setProbing] = useState(false)
  const [matching, setMatching] = useState(false)
  const [saving, setSaving] = useState(false)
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
    setFetchedModels([])
    setQuery('')
    try {
      const result = await tavernRpc.call('provider.models', { endpoint })
      setFetchedModels([...new Set(result.models.map((model) => model.trim()).filter((model) => model !== ''))])
      if (result.models.length === 0) {
        showToast(t('modelsFetchEmpty'))
      }
    } catch (error) {
      reportError('actionFetchModels', error)
    } finally {
      setProbing(false)
    }
  }

  const addModel = async (id: string): Promise<boolean> => {
    const trimmed = id.trim()
    if (trimmed === '' || selectedModels.some((model) => model.id === trimmed)) {
      return false
    }
    setMatching(true)
    try {
      const model = await matchModel(trimmed, values.baseUrl)
      setSelectedModels((current) =>
        current.some((entry) => entry.id === model.id) ? current : [...current, model]
      )
      setErrors((current) => ({ ...current, model: null }))
      return true
    } catch (error) {
      reportError('actionMatchModel', error)
      return false
    } finally {
      setMatching(false)
    }
  }

  const toggleFetched = (id: string): void => {
    if (selectedModels.some((model) => model.id === id)) {
      setSelectedModels((current) => current.filter((model) => model.id !== id))
      return
    }
    void addModel(id)
  }

  const addCustom = async (): Promise<void> => {
    if (await addModel(modelInput)) {
      setModelInput('')
    }
  }

  const patchModel = (next: ProviderModel): void => {
    setSelectedModels((current) => current.map((model) => (model.id === next.id ? next : model)))
  }

  const removeModel = (id: string): void => {
    setSelectedModels((current) => current.filter((model) => model.id !== id))
  }

  const rematchModel = async (id: string): Promise<void> => {
    const current = selectedModels.find((model) => model.id === id)
    if (current === undefined || matching) {
      return
    }
    setMatching(true)
    try {
      const matched = await matchModel(id, values.baseUrl)
      setSelectedModels((models) =>
        models.map((model) =>
          model.id === id
            ? {
                ...matched,
                reasoningEffort: matched.reasoningOptions.includes(model.reasoningEffort)
                  ? model.reasoningEffort
                  : 'off',
              }
            : model
        )
      )
    } catch (error) {
      reportError('actionMatchModel', error)
    } finally {
      setMatching(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (saving) {
      return
    }
    setSaving(true)
    try {
      const pending = modelInput.trim()
      let nextModels = selectedModels
      if (pending !== '' && !nextModels.some((model) => model.id === pending)) {
        const matched = await matchModel(pending, values.baseUrl)
        nextModels = [...nextModels, matched]
        setSelectedModels(nextModels)
        setModelInput('')
      }
      const found = validate(values, nextModels.length, keyMissing, t)
      setErrors(found)
      if (hasError(found)) {
        return
      }
      saveProfile(profile === null ? null : profile.id, toInput(values, nextModels), apiKey)
      showToast(t('modelsSaved'))
      onSaved()
    } catch (error) {
      reportError('actionSaveModels', error)
    } finally {
      setSaving(false)
    }
  }

  const needle = query.trim().toLowerCase()
  const visibleModels =
    needle === ''
      ? fetchedModels
      : fetchedModels.filter((model) => model.toLowerCase().includes(needle))
  const selectedIds = new Set(selectedModels.map((model) => model.id))

  return (
    <form className={styles.form} data-testid="model-profile-form" onSubmit={(event) => void submit(event)}>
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
          setFetchedModels([])
          setQuery('')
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
      <div className={`${styles.modelSection} ${styles.formWide}`}>
        <div className={styles.modelSectionHead}>
          <div className={styles.inlineText}>
            <span className={styles.inlineLabel}>{t('modelsModel')}</span>
            <span className={styles.inlineHint}>{t('modelsModelHint')}</span>
          </div>
          <Button
            type="button"
            variant="outlined"
            size="s"
            block={false}
            data-testid="model-fetch"
            onClick={() => void fetchModels()}
            disabled={probing}
          >
            {probing ? <Spinner size={14} label={t('modelsFetching')} /> : null}
            {probing ? t('modelsFetching') : t('modelsFetch')}
          </Button>
        </div>
        {fetchedModels.length === 0 ? (
          <p className={styles.modelHint}>{t('modelsCatalogHint')}</p>
        ) : (
          <div className={styles.modelCatalogBlock} data-testid="model-list">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder={t('modelsCatalogSearch')}
              ariaLabel={t('modelsCatalogSearch')}
              testId="model-catalog-search"
            />
            <div className={styles.modelChoices} role="group" aria-label={t('modelsModel')}>
              {visibleModels.map((modelId) => {
                const selected = selectedIds.has(modelId)
                return (
                  <button
                    key={modelId}
                    type="button"
                    data-testid="model-choice"
                    data-model-id={modelId}
                    aria-pressed={selected}
                    aria-label={modelId}
                    className={`${styles.modelChoice} ${selected ? styles.modelChoiceSelected : ''}`}
                    onClick={() => toggleFetched(modelId)}
                  >
                    <span className={styles.modelChoiceMark} aria-hidden="true">
                      {selected ? <IconCheckOutline16 /> : null}
                    </span>
                    <span className={styles.modelChoiceId}>{modelId}</span>
                  </button>
                )
              })}
            </div>
            {visibleModels.length === 0 ? (
              <p className={styles.modelHint}>{t('modelsSearchEmpty')}</p>
            ) : null}
          </div>
        )}
        <div className={styles.customRow}>
          <TextField
            value={modelInput}
            onChange={(value) => {
              setModelInput(value)
              setErrors((current) => ({ ...current, model: null }))
            }}
            label={t('modelsCustom')}
            hint={t('modelsCustomHint')}
            error={errors.model}
            placeholder={t('modelsCustomPlaceholder')}
            type="text"
            name="model"
            autoComplete="off"
            disabled={false}
            testId="model-model"
            maxLength={MODEL_MAX_LENGTH}
          />
          <Button
            type="button"
            variant="outlined"
            size="m"
            block={false}
            className={styles.customAdd}
            data-testid="model-add-custom"
            onClick={() => void addCustom()}
            disabled={matching || modelInput.trim() === ''}
          >
            {matching ? <Spinner size={14} label={t('modelsMatching')} /> : null}
            {t('modelsAddModel')}
          </Button>
        </div>
        <div className={styles.modelSelected} data-testid="model-selected-list">
          <div className={styles.modelSelectedHead}>
            <span className={styles.inlineLabel}>{t('modelsSelected')}</span>
            <span className={styles.modelSelectedSide}>
              {matching ? <span className={styles.modelMatching}>{t('modelsMatching')}</span> : null}
              <span className={styles.modelCount}>{selectedModels.length}</span>
            </span>
          </div>
          {selectedModels.length === 0 ? (
            <p className={styles.modelHint}>{t('modelsSelectedEmpty')}</p>
          ) : (
            selectedModels.map((model) => (
              <ModelParamsCard
                key={model.id}
                model={model}
                rematching={matching}
                onChange={patchModel}
                onRemove={removeModel}
                onRematch={(id) => void rematchModel(id)}
              />
            ))
          )}
        </div>
      </div>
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
        <Button type="submit" variant="primary" size="m" block={false} disabled={tokenDraftInvalid || saving}>
          {t('modelsSave')}
        </Button>
        <Button type="button" variant="outlined" size="m" block={false} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  )
}