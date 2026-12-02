import type { ReasoningEffort } from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import { DEFAULT_REASONING_OPTIONS, REASONING_EFFORTS, type ProviderModel } from './provider.js'
import { logWarn } from './log.js'
import {
  clearCatalogCache,
  readCatalogCache,
  touchCatalogCache,
  writeCatalogCache,
  type CachedModelCatalog,
} from './modelCatalogCache.js'

/** One reasoning control declared by a models.dev entry; budget-only entries stay inert here. */
interface ReasoningOption {
  readonly type: 'effort' | 'toggle' | 'budget_tokens'
  readonly values?: readonly (string | null)[]
}

/** The subset of a models.dev model entry this app reads; extra fields are ignored. */
interface Model {
  readonly id: string
  readonly name: string
  readonly canonical_model_id?: string
  readonly status?: string
  readonly attachment: boolean
  readonly reasoning: boolean
  readonly reasoning_options?: readonly ReasoningOption[]
  readonly modalities: { readonly input: readonly string[] }
  readonly limit: { readonly context: number; readonly output: number }
}

/** The subset of a models.dev provider entry this app reads. */
interface Provider {
  readonly id: string
  readonly api?: string
  readonly models: Readonly<Record<string, Model>>
}

interface Catalog {
  readonly providers: Readonly<Record<string, Provider>>
}

const MATCH_THRESHOLD = 60
const UNKNOWN_SUPPORTS_REASONING = true

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const afterProvider = (value: string): string => {
  const slash = value.lastIndexOf('/')
  return slash === -1 ? value : value.slice(slash + 1)
}

const withoutVersionSuffix = (value: string): string =>
  value
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/-(?:latest|preview|free)$/, '')

/** Every spelling worth comparing: raw, without a provider prefix, without a version suffix. */
const variants = (value: string): string[] => {
  const full = normalize(value)
  const short = normalize(afterProvider(value))
  return [
    ...new Set([full, withoutVersionSuffix(full), short, withoutVersionSuffix(short)]),
  ].filter((variant) => variant !== '')
}

const tokenOverlap = (left: string, right: string): number => {
  const wanted = left.split('-').filter((token) => token !== '')
  const available = new Set(right.split('-').filter((token) => token !== ''))
  return wanted.length === 0
    ? 0
    : wanted.filter((token) => available.has(token)).length / wanted.length
}

const scorePair = (query: string, candidate: string): number => {
  if (query === candidate) {
    return 100
  }
  const queryBare = withoutVersionSuffix(query)
  const candidateBare = withoutVersionSuffix(candidate)
  if (queryBare === candidateBare) {
    return 94
  }
  const overlap = tokenOverlap(query, candidate)
  if (query.endsWith(candidate) || candidate.endsWith(query)) {
    return overlap === 1 ? 78 : 0
  }
  if (query.includes(candidate) || candidate.includes(query)) {
    // A short fragment such as "custom" inside "my-custom-model" is too weak on its own.
    return Math.min(query.length, candidate.length) >= 8 && overlap === 1 ? 66 : 0
  }
  if (overlap === 1 && query.split('-').length >= 2) {
    return 62
  }
  return overlap >= 0.75 ? 46 : 0
}

const scoreAll = (query: readonly string[], candidate: readonly string[]): number => {
  let best = 0
  for (const left of query) {
    for (const right of candidate) {
      best = Math.max(best, scorePair(left, right))
    }
  }
  return best
}

const hostnameOf = (value: string): string | null => {
  try {
    return new URL(value).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** A provider whose own API host matches the endpoint wins ties against the same model elsewhere. */
const providerBoost = (provider: Provider, host: string | null, query: string): number => {
  let boost = 0
  if (host !== null) {
    const apiHost = provider.api === undefined ? null : hostnameOf(provider.api)
    if (apiHost === host) {
      boost += 30
    } else {
      const hostParts = new Set(host.split(/[.-]/))
      if (hostParts.has(provider.id)) {
        boost += 12
      }
    }
  }
  const normalizedQuery = normalize(query)
  if (
    normalizedQuery === provider.id ||
    normalizedQuery.startsWith(`${provider.id}-`) ||
    normalizedQuery.startsWith(`${provider.id}/`)
  ) {
    boost += 16
  }
  return boost
}

interface CatalogHit {
  readonly provider: Provider
  readonly model: Model
  readonly score: number
}

const bestCatalogHit = (catalog: Catalog, modelId: string, baseUrl: string): CatalogHit | null => {
  const host = hostnameOf(baseUrl)
  const query = variants(modelId)
  let best: CatalogHit | null = null
  for (const provider of Object.values(catalog.providers)) {
    const boost = providerBoost(provider, host, modelId)
    for (const model of Object.values(provider.models)) {
      const candidate = variants(model.id)
      if (model.canonical_model_id !== undefined) {
        candidate.push(...variants(model.canonical_model_id))
      }
      candidate.push(...variants(model.name))
      const raw = scoreAll(query, candidate)
      if (raw === 0) {
        continue
      }
      const canonicalBoost =
        model.canonical_model_id === undefined
          ? 0
          : model.canonical_model_id.startsWith(`${provider.id}/`)
            ? 18
            : -12
      const score = raw + boost + canonicalBoost + (model.status === 'deprecated' ? -8 : 0)
      if (score < MATCH_THRESHOLD) {
        continue
      }
      if (
        best === null ||
        score > best.score ||
        (score === best.score &&
          `${provider.id}/${model.id}` < `${best.provider.id}/${best.model.id}`)
      ) {
        best = { provider, model, score }
      }
    }
  }
  return best
}

const EFFORT_ALIASES: Readonly<Record<string, ReasoningEffort>> = {
  none: 'off',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
}

/** The effort levels the upstream catalog exposes, always including the option to send none. */
const reasoningOptionsOf = (model: Model): readonly ReasoningEffort[] => {
  if (!model.reasoning) {
    return ['off']
  }
  const declared = model.reasoning_options ?? []
  if (declared.length === 0) {
    return DEFAULT_REASONING_OPTIONS
  }
  const selected = new Set<ReasoningEffort>(['off'])
  let sawEffort = false
  let sawToggle = false
  for (const option of model.reasoning_options ?? []) {
    if (option.type === 'effort') {
      sawEffort = true
      for (const value of option.values ?? []) {
        const level = value === null ? 'off' : EFFORT_ALIASES[value]
        if (level !== undefined) {
          selected.add(level)
        }
      }
    } else if (option.type === 'toggle') {
      sawToggle = true
      selected.add('high')
    }
  }
  // A model that exposes only a token budget cannot express an effort level here;
  // keep the legacy scale instead of pretending it has no thinking support.
  return sawEffort || sawToggle
    ? REASONING_EFFORTS.filter((level) => selected.has(level))
    : DEFAULT_REASONING_OPTIONS
}

const capabilitiesOf = (
  hit: CatalogHit
): Pick<
  ProviderModel,
  | 'supportsImages'
  | 'supportsReasoning'
  | 'reasoningOptions'
  | 'contextWindow'
  | 'maxOutputTokens'
  | 'catalogId'
> => {
  const reasoningOptions = reasoningOptionsOf(hit.model)
  const supportsReasoning = reasoningOptions.length > 1
  return {
    supportsImages: hit.model.attachment || hit.model.modalities.input.includes('image'),
    supportsReasoning,
    reasoningOptions: supportsReasoning ? reasoningOptions : ['off'],
    contextWindow: hit.model.limit.context,
    maxOutputTokens: hit.model.limit.output,
    catalogId: `${hit.provider.id}/${hit.model.id}`,
  }
}

const CATALOG_URL = 'https://models.dev/catalog.json?type=all'
const CATALOG_ATTEMPTS = 2
const CATALOG_RETRY_DELAY_MS = 750
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000

const catalogError = (where: string, problem: string): Error =>
  new Error(`models.dev catalog field ${where} ${problem}`)

const requireRecord = (value: unknown, where: string): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw catalogError(where, 'must be an object')
  }
  return value
}

const requireString = (record: Record<string, unknown>, field: string, where: string): string => {
  const value = record[field]
  if (typeof value !== 'string' || value === '') {
    throw catalogError(`${where}.${field}`, 'must be a non-empty string')
  }
  return value
}

const requireBoolean = (record: Record<string, unknown>, field: string, where: string): boolean => {
  const value = record[field]
  if (typeof value !== 'boolean') {
    throw catalogError(`${where}.${field}`, 'must be a boolean')
  }
  return value
}

const requireNumber = (record: Record<string, unknown>, field: string, where: string): number => {
  const value = record[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw catalogError(`${where}.${field}`, 'must be a finite number')
  }
  return value
}

const requireStringArray = (value: unknown, where: string): readonly string[] => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw catalogError(where, 'must be a string array')
  }
  return value
}

const parseReasoningOptions = (value: unknown, where: string): readonly ReasoningOption[] => {
  if (!Array.isArray(value)) {
    throw catalogError(where, 'must be an array')
  }
  return value.map((entry, index) => {
    const option = requireRecord(entry, `${where}[${index}]`)
    const type = option['type']
    if (type !== 'effort' && type !== 'toggle' && type !== 'budget_tokens') {
      throw catalogError(`${where}[${index}].type`, 'must be effort, toggle or budget_tokens')
    }
    if (type !== 'effort') {
      return { type }
    }
    const values = option['values']
    if (
      !Array.isArray(values) ||
      values.some((item) => item !== null && typeof item !== 'string')
    ) {
      throw catalogError(`${where}[${index}].values`, 'must be an array of strings or null')
    }
    return { type, values }
  })
}

const parseModel = (value: unknown, where: string): Model => {
  const record = requireRecord(value, where)
  const modalities = requireRecord(record['modalities'], `${where}.modalities`)
  const limit = requireRecord(record['limit'], `${where}.limit`)
  const canonical = record['canonical_model_id']
  const status = record['status']
  const reasoningOptions = record['reasoning_options']
  return {
    id: requireString(record, 'id', where),
    name: requireString(record, 'name', where),
    attachment: requireBoolean(record, 'attachment', where),
    reasoning: requireBoolean(record, 'reasoning', where),
    modalities: { input: requireStringArray(modalities['input'], `${where}.modalities.input`) },
    limit: {
      context: requireNumber(limit, 'context', `${where}.limit`),
      output: requireNumber(limit, 'output', `${where}.limit`),
    },
    ...(typeof canonical === 'string' ? { canonical_model_id: canonical } : {}),
    ...(typeof status === 'string' ? { status } : {}),
    ...(reasoningOptions === undefined
      ? {}
      : {
          reasoning_options: parseReasoningOptions(reasoningOptions, `${where}.reasoning_options`),
        }),
  }
}

const parseProvider = (key: string, value: unknown): Provider => {
  const where = `providers["${key}"]`
  const record = requireRecord(value, where)
  const modelsRecord = requireRecord(record['models'], `${where}.models`)
  const models: Record<string, Model> = {}
  for (const [modelKey, modelValue] of Object.entries(modelsRecord)) {
    models[modelKey] = parseModel(modelValue, `${where}.models["${modelKey}"]`)
  }
  const api = record['api']
  return {
    id: requireString(record, 'id', where),
    ...(typeof api === 'string' ? { api } : {}),
    models,
  }
}

const parseCatalog = (value: unknown): Catalog => {
  const root = requireRecord(value, 'root')
  const providersRecord = requireRecord(root['providers'], 'providers')
  const providers: Record<string, Provider> = {}
  for (const [key, provider] of Object.entries(providersRecord)) {
    providers[key] = parseProvider(key, provider)
  }
  return { providers }
}

type CatalogFetch =
  | { readonly notModified: true }
  | { readonly notModified: false; readonly payload: string; readonly etag: string | null }

const fetchCatalog = async (etag: string | null): Promise<CatalogFetch> => {
  let lastError: unknown = null
  for (let attempt = 1; attempt <= CATALOG_ATTEMPTS; attempt += 1) {
    try {
      const headers: Record<string, string> = { accept: 'application/json' }
      if (etag !== null) {
        headers['if-none-match'] = etag
      }
      const response = await fetch(CATALOG_URL, { headers })
      if (response.status === 304) {
        return { notModified: true }
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`)
      }
      return {
        notModified: false,
        payload: await response.text(),
        etag: response.headers.get('etag'),
      }
    } catch (error) {
      lastError = error
      if (attempt < CATALOG_ATTEMPTS) {
        logWarn('model_catalog.fetch_retry', {
          url: CATALOG_URL,
          attempt,
          error: error instanceof Error ? error.message : String(error),
        })
        await new Promise<void>((resolve) => {
          setTimeout(resolve, CATALOG_RETRY_DELAY_MS)
        })
      }
    }
  }
  throw new Error(
    `Failed to load the models.dev catalog from ${CATALOG_URL}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    { cause: lastError }
  )
}

let refreshPromise: Promise<Catalog> | null = null

const refreshCatalog = (etag: string | null): Promise<Catalog> => {
  if (refreshPromise !== null) {
    return refreshPromise
  }
  refreshPromise = fetchCatalog(etag)
    .then(async (result) => {
      if (result.notModified) {
        const cached = await readCatalogCache()
        if (cached === null) {
          throw new Error('models.dev returned 304 but no cached catalog exists')
        }
        await touchCatalogCache(Date.now())
        return parseCatalog(JSON.parse(cached.payload))
      }
      const catalog = parseCatalog(JSON.parse(result.payload))
      try {
        await writeCatalogCache(result.payload, result.etag)
      } catch (error) {
        logWarn('model_catalog.cache_write_failed', {
          url: CATALOG_URL,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      return catalog
    })
    .finally(() => {
      refreshPromise = null
    })
  return refreshPromise
}

let catalogPromise: Promise<Catalog> | null = null

/**
 * Loads and validates the models.dev catalog. A persisted copy answers immediately;
 * after 24 hours it is refreshed in the background while the cached copy keeps working.
 */
export const loadModelCatalog = (): Promise<Catalog> => {
  if (catalogPromise !== null) {
    return catalogPromise
  }
  catalogPromise = (async (): Promise<Catalog> => {
    let cached: CachedModelCatalog | null = null
    try {
      cached = await readCatalogCache()
    } catch (error) {
      logWarn('model_catalog.cache_read_failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
    if (cached !== null) {
      try {
        const catalog = parseCatalog(JSON.parse(cached.payload))
        if (Date.now() - cached.fetchedAt >= CATALOG_TTL_MS) {
          void refreshCatalog(cached.etag).catch((error: unknown) => {
            logWarn('model_catalog.background_refresh_failed', {
              error: error instanceof Error ? error.message : String(error),
            })
          })
        }
        return catalog
      } catch (error) {
        logWarn('model_catalog.cache_invalid', {
          error: error instanceof Error ? error.message : String(error),
        })
        try {
          await clearCatalogCache()
        } catch (clearError) {
          logWarn('model_catalog.cache_clear_failed', {
            error: clearError instanceof Error ? clearError.message : String(clearError),
          })
        }
      }
    }
    return refreshCatalog(null)
  })().catch((error: unknown) => {
    catalogPromise = null
    throw error
  })
  return catalogPromise
}

/**
 * A model with no catalog data: the user's own id and editable defaults. Saving a
 * custom model must never wait for models.dev, so this is the local path.
 */
export const customModel = (modelId: string): ProviderModel => {
  const id = modelId.trim()
  if (id === '') {
    throw new Error('Cannot create a custom model with an empty id')
  }
  return {
    id,
    name: id,
    supportsImages: false,
    supportsReasoning: UNKNOWN_SUPPORTS_REASONING,
    reasoningOptions: DEFAULT_REASONING_OPTIONS,
    reasoningEffort: 'off',
    contextWindow: null,
    maxOutputTokens: null,
    catalogId: null,
  }
}

/**
 * Matches an endpoint model id against models.dev. Known catalog entries contribute
 * image/reasoning/context capabilities; unknown custom ids stay user-editable and
 * keep thinking available so an older custom model does not lose its slider.
 */
export const matchModel = async (modelId: string, baseUrl: string): Promise<ProviderModel> => {
  const id = modelId.trim()
  if (id === '') {
    throw new Error('Cannot match an empty model id')
  }
  const catalog = await loadModelCatalog()
  const hit = bestCatalogHit(catalog, id, baseUrl)
  if (hit === null) {
    return customModel(id)
  }
  return {
    id,
    name: hit.model.name,
    reasoningEffort: 'off',
    ...capabilitiesOf(hit),
  }
}
