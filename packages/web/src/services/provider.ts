import { create } from 'zustand'
import { REASONING_EFFORT_VALUES, type AgentProvider, type ReasoningEffort } from '@dsc/contracts'
import { logWarn } from './log.js'

/** One model offered by a service, with the capabilities the composer and settings need. */
export interface ProviderModel {
  readonly id: string
  /** Display name from the catalog; a custom model keeps its id. */
  readonly name: string
  readonly supportsImages: boolean
  readonly supportsReasoning: boolean
  /** The levels this model's upstream exposes, in display order. */
  readonly reasoningOptions: readonly ReasoningEffort[]
  /** Sent with requests for this model only. */
  readonly reasoningEffort: ReasoningEffort
  readonly contextWindow: number | null
  readonly maxOutputTokens: number | null
  /** The models.dev entry the capabilities came from, if any. */
  readonly catalogId: string | null
}

/** A saved OpenAI-compatible endpoint. The API key is stored apart from the profile record. */
export interface ProviderProfile {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  /** Fallback sampling values; a preset's own values take precedence. */
  readonly temperature: number
  readonly maxTokens: number
  readonly models: readonly ProviderModel[]
}

/** The fields the settings form edits. */
export interface ProviderProfileInput {
  readonly name: string
  readonly baseUrl: string
  readonly temperature: number
  readonly maxTokens: number
  readonly models: readonly ProviderModel[]
}

/** A profile, one of its models and the key: everything a generation request needs. */
export interface ActiveProvider {
  readonly profile: ProviderProfile
  readonly model: ProviderModel
  readonly apiKey: string
}

export const DEFAULT_TEMPERATURE = 0.8
export const DEFAULT_MAX_TOKENS = 1024
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'off'
/** Ordered from quietest to deepest; the UI maps a model's upstream options onto this scale. */
export const REASONING_EFFORTS = REASONING_EFFORT_VALUES

/** What a custom model without catalog data offers, matching the pre-catalog behaviour. */
export const DEFAULT_REASONING_OPTIONS = [
  'off',
  'low',
  'medium',
  'high',
] as const satisfies readonly ReasoningEffort[]

const isReasoningEffort = (value: unknown): value is ReasoningEffort =>
  typeof value === 'string' && (REASONING_EFFORTS as readonly string[]).includes(value)

const PROFILES_KEY = 'soulmojito:providers'
const ACTIVE_KEY = 'soulmojito:provider-active'
const ACTIVE_MODEL_KEY = 'soulmojito:provider-active-model'
const keyOf = (id: string): string => `soulmojito:provider-key:${id}`

/** The single-provider settings written by the chat demo this app was forked from. */
const LEGACY_KEYS = {
  apiKey: 'chat-demo:api-key',
  baseUrl: 'chat-demo:provider-base-url',
  model: 'chat-demo:provider-model',
} as const

interface ProviderStore {
  readonly profiles: readonly ProviderProfile[]
  readonly activeId: string | null
  readonly activeModelId: string | null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Local storage can be unavailable (private mode, quota). Settings then live in
 * memory for the session; the first failure is reported on the console.
 */
const readStorage = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch (error) {
    logWarn('providers.storage_unreadable', {
      key,
      message: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

const writeStorage = (key: string, value: string | null): void => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch (error) {
    logWarn('providers.storage_unwritable', {
      key,
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

const finiteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const nullableNumber = (value: unknown): number | null => (finiteNumber(value) ? value : null)

const normalizeReasoningOptions = (
  options: readonly ReasoningEffort[]
): readonly ReasoningEffort[] =>
  REASONING_EFFORTS.filter((level) => level === 'off' || options.includes(level))

const legacyModel = (model: string, reasoningEffort: ReasoningEffort): ProviderModel => ({
  id: model,
  name: model,
  supportsImages: false,
  supportsReasoning: true,
  reasoningOptions: DEFAULT_REASONING_OPTIONS,
  reasoningEffort,
  contextWindow: null,
  maxOutputTokens: null,
  catalogId: null,
})

/** Validates one stored model; a malformed entry is reported and skipped. */
const parseProviderModel = (value: unknown, index: number): ProviderModel | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    value.id.trim() === '' ||
    (typeof value.name !== 'string' && value.name !== undefined)
  ) {
    logWarn('providers.model_malformed', { index })
    return null
  }
  const supportsReasoning = value.supportsReasoning !== false
  const rawEffort = 'reasoningEffort' in value ? value.reasoningEffort : DEFAULT_REASONING_EFFORT
  if (!isReasoningEffort(rawEffort)) {
    logWarn('providers.model_malformed', { index })
    return null
  }
  const storedOptions = Array.isArray(value.reasoningOptions)
    ? value.reasoningOptions.filter(isReasoningEffort)
    : []
  const reasoningOptions = supportsReasoning
    ? normalizeReasoningOptions(
        storedOptions.length === 0 ? DEFAULT_REASONING_OPTIONS : storedOptions
      )
    : (['off'] as const)
  const id = value.id.trim()
  return {
    id,
    name: typeof value.name === 'string' && value.name.trim() !== '' ? value.name.trim() : id,
    supportsImages: value.supportsImages === true,
    supportsReasoning,
    reasoningOptions,
    reasoningEffort:
      supportsReasoning && reasoningOptions.includes(rawEffort)
        ? rawEffort
        : DEFAULT_REASONING_EFFORT,
    contextWindow: nullableNumber(value.contextWindow),
    maxOutputTokens: nullableNumber(value.maxOutputTokens),
    catalogId:
      typeof value.catalogId === 'string' && value.catalogId.trim() !== ''
        ? value.catalogId.trim()
        : null,
  }
}

const dedupeModels = (models: readonly ProviderModel[]): readonly ProviderModel[] => {
  const seen = new Set<string>()
  const unique: ProviderModel[] = []
  for (const model of models) {
    if (seen.has(model.id)) {
      continue
    }
    seen.add(model.id)
    unique.push(model)
  }
  return unique
}

/** Validates one stored profile; a malformed entry is reported and skipped rather than crashing the app. */
const parseProfile = (value: unknown, index: number): ProviderProfile | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.baseUrl !== 'string' ||
    !finiteNumber(value.temperature) ||
    !finiteNumber(value.maxTokens)
  ) {
    logWarn('providers.profile_malformed', { index })
    return null
  }
  const rawModels = Array.isArray(value.models) ? value.models : []
  const parsedModels = rawModels.flatMap((entry, modelIndex) => {
    const model = parseProviderModel(entry, modelIndex)
    return model === null ? [] : [model]
  })
  const legacyEffort =
    'reasoningEffort' in value && isReasoningEffort(value.reasoningEffort)
      ? value.reasoningEffort
      : DEFAULT_REASONING_EFFORT
  const legacyModelId = typeof value.model === 'string' ? value.model.trim() : ''
  const models =
    parsedModels.length > 0
      ? dedupeModels(parsedModels)
      : legacyModelId === ''
        ? []
        : [legacyModel(legacyModelId, legacyEffort)]
  return {
    id: value.id,
    name: value.name,
    baseUrl: value.baseUrl,
    temperature: value.temperature,
    maxTokens: value.maxTokens,
    models,
  }
}

const parseProfiles = (raw: string | null): readonly ProviderProfile[] => {
  if (raw === null) {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    logWarn('providers.profiles_invalid_json', {
      message: cause instanceof Error ? cause.message : String(cause),
    })
    return []
  }
  if (!Array.isArray(parsed)) {
    logWarn('providers.profiles_not_array', {})
    return []
  }
  return parsed.flatMap((entry, index) => {
    const profile = parseProfile(entry, index)
    return profile === null ? [] : [profile]
  })
}

/** Moves the chat demo's single provider into a profile once, so an existing setup keeps working. */
const migrateLegacyProvider = (): readonly ProviderProfile[] => {
  const baseUrl = readStorage(LEGACY_KEYS.baseUrl)?.trim() ?? ''
  const profiles = parseProfiles(readStorage(PROFILES_KEY))
  if (profiles.length > 0 || baseUrl === '') {
    return profiles
  }
  const modelId = readStorage(LEGACY_KEYS.model)?.trim() ?? ''
  const legacy: ProviderProfile = {
    id: 'default',
    name: 'Default',
    baseUrl,
    temperature: DEFAULT_TEMPERATURE,
    maxTokens: DEFAULT_MAX_TOKENS,
    models: modelId === '' ? [] : [legacyModel(modelId, DEFAULT_REASONING_EFFORT)],
  }
  const apiKey = readStorage(LEGACY_KEYS.apiKey) ?? ''
  writeStorage(keyOf(legacy.id), apiKey)
  writeStorage(PROFILES_KEY, JSON.stringify([legacy]))
  writeStorage(ACTIVE_KEY, legacy.id)
  writeStorage(ACTIVE_MODEL_KEY, legacy.models[0]?.id ?? null)
  // The move is complete only once the old entries are taken away: left in place they would
  // rebuild a profile the user has since deleted. They stay when the new entries did not
  // land (storage can be full or blocked), so the move is tried again next time.
  const moved =
    readStorage(PROFILES_KEY) === JSON.stringify([legacy]) &&
    readStorage(keyOf(legacy.id)) === apiKey
  if (moved) {
    for (const key of Object.values(LEGACY_KEYS)) {
      writeStorage(key, null)
    }
  }
  return [legacy]
}

const activeModelOf = (profile: ProviderProfile | null, stored: string | null): string | null => {
  if (profile === null) {
    return null
  }
  return profile.models.some((model) => model.id === stored)
    ? stored
    : (profile.models[0]?.id ?? null)
}

/** The profiles, the active one and its model as storage holds them. */
const readStore = (): ProviderStore => {
  const profiles = migrateLegacyProvider()
  const storedActive = readStorage(ACTIVE_KEY)
  const activeId = profiles.some((profile) => profile.id === storedActive)
    ? storedActive
    : (profiles[0]?.id ?? null)
  const profile = profiles.find((entry) => entry.id === activeId)
  return {
    profiles,
    activeId,
    activeModelId: activeModelOf(profile ?? null, readStorage(ACTIVE_MODEL_KEY)),
  }
}

export const useProviders = create<ProviderStore>(readStore)

/**
 * Another tab saving the profiles or the active selection is followed at once. A key is read
 * from storage when a request is made; with the address it was saved for kept in step, the two
 * never come from different saves.
 */
const followOtherTab = (event: StorageEvent): void => {
  if (
    event.key !== null &&
    event.key !== PROFILES_KEY &&
    event.key !== ACTIVE_KEY &&
    event.key !== ACTIVE_MODEL_KEY
  ) {
    return
  }
  useProviders.setState(readStore())
}

window.addEventListener('storage', followOtherTab)

const persist = (next: ProviderStore): void => {
  writeStorage(PROFILES_KEY, JSON.stringify(next.profiles))
  writeStorage(ACTIVE_KEY, next.activeId)
  writeStorage(ACTIVE_MODEL_KEY, next.activeModelId)
}

const setStore = (next: ProviderStore): void => {
  useProviders.setState(next)
  persist(next)
}

/** The endpoint as a parsed http(s) URL; null for anything else. */
const parseHttpUrl = (value: string): URL | null => {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) ? url : null
  } catch {
    return null
  }
}

export const isHttpUrl = (value: string): boolean => parseHttpUrl(value) !== null

/** A server on this machine or the local network: OpenAI-compatible local servers need no key. */
export const isLocalEndpoint = (value: string): boolean => {
  const url = parseHttpUrl(value)
  if (url === null) {
    return false
  }
  const host = url.hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  )
}

/** The part of an endpoint a key belongs to: scheme, host and port. Null for what is not an http(s) URL. */
export const endpointOrigin = (baseUrl: string): string | null =>
  parseHttpUrl(baseUrl)?.origin ?? null

/** The origin as a message names it; an address that is not a usable endpoint is called that. */
const namedOrigin = (baseUrl: string): string =>
  endpointOrigin(baseUrl) ?? 'an address that is not a usable endpoint'

/** True when `baseUrl` is not on the origin the profile is on now; an unusable URL moves nothing. */
export const changesOrigin = (current: ProviderProfile, baseUrl: string): boolean => {
  const before = endpointOrigin(current.baseUrl)
  const after = endpointOrigin(baseUrl)
  return before !== null && after !== null && before !== after
}

/**
 * True when moving a profile that has a key to `baseUrl` would leave it without a
 * key for that origin. A key is issued by one host, so it is never carried over to
 * another: the new origin needs its own key. Where the stored address is not a
 * usable endpoint the host of its key is unknown, so the key is not carried anywhere.
 */
export const keyNeededForNewOrigin = (
  current: ProviderProfile | null,
  baseUrl: string,
  apiKey: string,
  storedKey: string
): boolean =>
  current !== null &&
  apiKey === '' &&
  storedKey !== '' &&
  (endpointOrigin(current.baseUrl) === null || changesOrigin(current, baseUrl))

/** The active profile and model with the key; null when nothing complete is active. */
export const getActiveProvider = (): ActiveProvider | null => {
  const { profiles, activeId, activeModelId } = useProviders.getState()
  const profile = profiles.find((entry) => entry.id === activeId)
  if (profile === undefined) {
    return null
  }
  const model = profile.models.find((entry) => entry.id === activeModelId) ?? profile.models[0]
  return model === undefined
    ? null
    : { profile, model, apiKey: readStorage(keyOf(profile.id)) ?? '' }
}

export const useActiveProvider = (): ActiveProvider | null => {
  const profiles = useProviders((state) => state.profiles)
  const activeId = useProviders((state) => state.activeId)
  const activeModelId = useProviders((state) => state.activeModelId)
  const profile = profiles.find((entry) => entry.id === activeId)
  if (profile === undefined) {
    return null
  }
  const model = profile.models.find((entry) => entry.id === activeModelId) ?? profile.models[0]
  return model === undefined
    ? null
    : { profile, model, apiKey: readStorage(keyOf(profile.id)) ?? '' }
}

/** The provider a generation needs, or null while the active profile or model is incomplete. */
export const toAgentProvider = (active: ActiveProvider): AgentProvider | null => {
  const baseUrl = active.profile.baseUrl.trim()
  const model = active.model.id.trim()
  // Local servers commonly accept any bearer value (or ignore it); a keyless
  // local provider is ready, while a keyless remote endpoint is not.
  const apiKey = active.apiKey !== '' ? active.apiKey : isLocalEndpoint(baseUrl) ? 'local' : ''
  if (!isHttpUrl(baseUrl) || model === '' || apiKey === '') {
    return null
  }
  return {
    kind: 'openai-compatible',
    baseUrl,
    apiKey,
    model,
    temperature: active.profile.temperature,
    maxTokens: active.profile.maxTokens,
    reasoningEffort: active.model.reasoningEffort,
  }
}

export const getAgentProvider = (): AgentProvider | null => {
  const active = getActiveProvider()
  return active === null ? null : toAgentProvider(active)
}

const normalizedModel = (model: ProviderModel): ProviderModel => {
  const id = model.id.trim()
  if (id === '') {
    throw new Error('Provider model id cannot be empty')
  }
  const supportsReasoning = model.supportsReasoning
  const reasoningOptions = supportsReasoning
    ? normalizeReasoningOptions(
        model.reasoningOptions.length === 0 ? DEFAULT_REASONING_OPTIONS : model.reasoningOptions
      )
    : (['off'] as const)
  return {
    id,
    name: model.name.trim() === '' ? id : model.name.trim(),
    supportsImages: model.supportsImages,
    supportsReasoning,
    reasoningOptions,
    reasoningEffort:
      supportsReasoning && reasoningOptions.includes(model.reasoningEffort)
        ? model.reasoningEffort
        : DEFAULT_REASONING_EFFORT,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxOutputTokens,
    catalogId:
      model.catalogId === null || model.catalogId.trim() === '' ? null : model.catalogId.trim(),
  }
}

const trimmedInput = (input: ProviderProfileInput): ProviderProfileInput => ({
  name: input.name.trim(),
  baseUrl: input.baseUrl.trim(),
  temperature: input.temperature,
  maxTokens: input.maxTokens,
  models: dedupeModels(input.models.map(normalizedModel)),
})

/**
 * Creates a profile (`id` null) or updates one. An empty `apiKey` keeps the key
 * already stored for the profile, unless the endpoint moves to another origin:
 * that key belongs to the old host, so the call throws instead.
 */
export const saveProfile = (
  id: string | null,
  input: ProviderProfileInput,
  apiKey: string
): ProviderProfile => {
  const { profiles, activeId, activeModelId } = useProviders.getState()
  const fields = trimmedInput(input)
  if (fields.models.length === 0) {
    throw new Error('Provider profile needs at least one model')
  }
  if (id === null) {
    const created: ProviderProfile = {
      id: crypto.randomUUID(),
      ...fields,
    }
    writeStorage(keyOf(created.id), apiKey)
    const shouldActivate = activeId === null
    setStore({
      profiles: [...profiles, created],
      activeId: shouldActivate ? created.id : activeId,
      activeModelId: shouldActivate ? (created.models[0]?.id ?? null) : activeModelId,
    })
    return created
  }
  const current = profiles.find((entry) => entry.id === id)
  if (current === undefined) {
    throw new Error(`Provider profile "${id}" does not exist`)
  }
  if (keyNeededForNewOrigin(current, fields.baseUrl, apiKey, readStorage(keyOf(id)) ?? '')) {
    throw new Error(
      `Provider profile "${id}" would move from ${namedOrigin(current.baseUrl)} to ${namedOrigin(fields.baseUrl)} and keep the key stored for the old origin: a key is not sent to another host, so pass the key for the new one`
    )
  }
  if (apiKey !== '') {
    writeStorage(keyOf(id), apiKey)
  }
  const updated: ProviderProfile = { id, ...fields }
  const nextActiveModelId =
    activeId === id
      ? updated.models.some((model) => model.id === activeModelId)
        ? activeModelId
        : (updated.models[0]?.id ?? null)
      : activeModelId
  setStore({
    profiles: profiles.map((entry) => (entry.id === id ? updated : entry)),
    activeId,
    activeModelId: nextActiveModelId,
  })
  return updated
}

export const deleteProfile = (id: string): void => {
  const { profiles, activeId, activeModelId } = useProviders.getState()
  const remaining = profiles.filter((entry) => entry.id !== id)
  writeStorage(keyOf(id), null)
  if (activeId === id) {
    const next = remaining[0]
    setStore({
      profiles: remaining,
      activeId: next?.id ?? null,
      activeModelId: next?.models[0]?.id ?? null,
    })
    return
  }
  const activeProfile = profiles.find((entry) => entry.id === activeId)
  setStore({
    profiles: remaining,
    activeId,
    activeModelId: activeModelOf(activeProfile ?? null, activeModelId),
  })
}

export const activateProfile = (id: string): void => {
  const { profiles, activeModelId } = useProviders.getState()
  const profile = profiles.find((entry) => entry.id === id)
  if (profile === undefined) {
    throw new Error(`Provider profile "${id}" does not exist`)
  }
  setStore({ profiles, activeId: id, activeModelId: activeModelOf(profile, activeModelId) })
}

/** Chooses one model of a service; the profile becomes active with it. */
export const activateModel = (profileId: string, modelId: string): void => {
  const { profiles } = useProviders.getState()
  const profile = profiles.find((entry) => entry.id === profileId)
  if (profile === undefined) {
    throw new Error(`Provider profile "${profileId}" does not exist`)
  }
  if (!profile.models.some((model) => model.id === modelId)) {
    throw new Error(`Provider model "${modelId}" does not exist in profile "${profileId}"`)
  }
  setStore({ profiles, activeId: profileId, activeModelId: modelId })
}

/** Sets how much reasoning the named model may spend; the choice is per model. */
export const setModelReasoningEffort = (
  profileId: string,
  modelId: string,
  reasoningEffort: ReasoningEffort
): void => {
  const { profiles, activeId, activeModelId } = useProviders.getState()
  const profile = profiles.find((entry) => entry.id === profileId)
  const model = profile?.models.find((entry) => entry.id === modelId)
  if (profile === undefined || model === undefined) {
    throw new Error(`Provider model "${modelId}" does not exist in profile "${profileId}"`)
  }
  if (!model.supportsReasoning) {
    throw new Error(`Provider model "${modelId}" does not support reasoning`)
  }
  if (!model.reasoningOptions.includes(reasoningEffort)) {
    throw new Error(
      `Provider model "${modelId}" does not accept reasoning effort "${reasoningEffort}"; it offers ${model.reasoningOptions.join(', ')}`
    )
  }
  setStore({
    profiles: profiles.map((entry) =>
      entry.id === profileId
        ? {
            ...entry,
            models: entry.models.map((item) =>
              item.id === modelId ? { ...item, reasoningEffort } : item
            ),
          }
        : entry
    ),
    activeId,
    activeModelId,
  })
}

/** Re-reads the key of a profile; the key lives outside the store because it never enters React state. */
export const readProfileKey = (id: string): string => readStorage(keyOf(id)) ?? ''
