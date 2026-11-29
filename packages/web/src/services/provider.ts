import { create } from 'zustand'
import type { AgentProvider, ReasoningEffort } from '@dsc/contracts'
import { logWarn } from './log.js'

/** A saved OpenAI-compatible endpoint. The API key is stored apart from the profile record. */
export interface ProviderProfile {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly model: string
  /** Fallback sampling values; a preset's own values take precedence. */
  readonly temperature: number
  readonly maxTokens: number
  /** Reasoning level sent with this service's requests; `off` asks for none. */
  readonly reasoningEffort: ReasoningEffort
}

/** The fields the settings form edits. */
export interface ProviderProfileInput {
  readonly name: string
  readonly baseUrl: string
  readonly model: string
  readonly temperature: number
  readonly maxTokens: number
}

/** A profile together with its key: everything a generation request needs. */
export interface ActiveProvider {
  readonly profile: ProviderProfile
  readonly apiKey: string
}

export const DEFAULT_TEMPERATURE = 0.8
export const DEFAULT_MAX_TOKENS = 1024
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'off'
/** Ordered from quietest to deepest; the composer slider maps positions onto this list. */
export const REASONING_EFFORTS = ['off', 'low', 'medium', 'high'] as const satisfies readonly ReasoningEffort[]

const isReasoningEffort = (value: unknown): value is ReasoningEffort =>
  typeof value === 'string' && (REASONING_EFFORTS as readonly string[]).includes(value)

const PROFILES_KEY = 'soulmojito:providers'
const ACTIVE_KEY = 'soulmojito:provider-active'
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

const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Validates one stored profile; a malformed entry is reported and skipped rather than crashing the app. */
const parseProfile = (value: unknown, index: number): ProviderProfile | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.baseUrl !== 'string' ||
    typeof value.model !== 'string' ||
    !finiteNumber(value.temperature) ||
    !finiteNumber(value.maxTokens)
  ) {
    logWarn('providers.profile_malformed', { index })
    return null
  }
  // Profiles saved before reasoning effort existed carry no field; they start at `off`.
  const reasoningEffort =
    'reasoningEffort' in value ? value.reasoningEffort : DEFAULT_REASONING_EFFORT
  if (!isReasoningEffort(reasoningEffort)) {
    logWarn('providers.profile_malformed', { index })
    return null
  }
  return {
    id: value.id,
    name: value.name,
    baseUrl: value.baseUrl,
    model: value.model,
    temperature: value.temperature,
    maxTokens: value.maxTokens,
    reasoningEffort,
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
    logWarn('providers.profiles_invalid_json', { message: cause instanceof Error ? cause.message : String(cause) })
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
  const legacy: ProviderProfile = {
    id: 'default',
    name: 'Default',
    baseUrl,
    model: readStorage(LEGACY_KEYS.model)?.trim() || '',
    temperature: DEFAULT_TEMPERATURE,
    maxTokens: DEFAULT_MAX_TOKENS,
    reasoningEffort: DEFAULT_REASONING_EFFORT,
  }
  const apiKey = readStorage(LEGACY_KEYS.apiKey) ?? ''
  writeStorage(keyOf(legacy.id), apiKey)
  writeStorage(PROFILES_KEY, JSON.stringify([legacy]))
  writeStorage(ACTIVE_KEY, legacy.id)
  // The move is complete only once the old entries are taken away: left in place they would
  // rebuild a profile the user has since deleted. They stay when the new entries did not
  // land (storage can be full or blocked), so the move is tried again next time.
  const moved =
    readStorage(PROFILES_KEY) === JSON.stringify([legacy]) && readStorage(keyOf(legacy.id)) === apiKey
  if (moved) {
    for (const key of Object.values(LEGACY_KEYS)) {
      writeStorage(key, null)
    }
  }
  return [legacy]
}

/** The profiles and the active one as storage holds them. */
const readStore = (): ProviderStore => {
  const profiles = migrateLegacyProvider()
  const storedActive = readStorage(ACTIVE_KEY)
  const activeId = profiles.some((profile) => profile.id === storedActive) ? storedActive : (profiles[0]?.id ?? null)
  return { profiles, activeId }
}

export const useProviders = create<ProviderStore>(readStore)

/**
 * Another tab saving the profiles or the active one is followed at once. A key is read from
 * storage when a request is made; with the address it was saved for kept in step, the two
 * never come from different saves.
 */
const followOtherTab = (event: StorageEvent): void => {
  if (event.key !== null && event.key !== PROFILES_KEY && event.key !== ACTIVE_KEY) {
    return
  }
  useProviders.setState(readStore())
}

window.addEventListener('storage', followOtherTab)

const persist = (next: ProviderStore): void => {
  writeStorage(PROFILES_KEY, JSON.stringify(next.profiles))
  writeStorage(ACTIVE_KEY, next.activeId)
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

/** The part of an endpoint a key belongs to: scheme, host and port. Null for what is not an http(s) URL. */
export const endpointOrigin = (baseUrl: string): string | null => parseHttpUrl(baseUrl)?.origin ?? null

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

/** The active profile with its key; null when no profile is active. */
export const getActiveProvider = (): ActiveProvider | null => {
  const { profiles, activeId } = useProviders.getState()
  const profile = profiles.find((entry) => entry.id === activeId)
  return profile === undefined ? null : { profile, apiKey: readStorage(keyOf(profile.id)) ?? '' }
}

export const useActiveProvider = (): ActiveProvider | null => {
  const profiles = useProviders((state) => state.profiles)
  const activeId = useProviders((state) => state.activeId)
  const profile = profiles.find((entry) => entry.id === activeId)
  if (profile === undefined) {
    return null
  }
  return { profile, apiKey: readStorage(keyOf(profile.id)) ?? '' }
}

/** The provider a generation needs, or null while the active profile is incomplete. */
export const toAgentProvider = (active: ActiveProvider): AgentProvider | null => {
  const baseUrl = active.profile.baseUrl.trim()
  const model = active.profile.model.trim()
  if (!isHttpUrl(baseUrl) || model === '' || active.apiKey === '') {
    return null
  }
  return {
    kind: 'openai-compatible',
    baseUrl,
    apiKey: active.apiKey,
    model,
    temperature: active.profile.temperature,
    maxTokens: active.profile.maxTokens,
    reasoningEffort: active.profile.reasoningEffort,
  }
}

export const getAgentProvider = (): AgentProvider | null => {
  const active = getActiveProvider()
  return active === null ? null : toAgentProvider(active)
}

const trimmedInput = (input: ProviderProfileInput): ProviderProfileInput => ({
  name: input.name.trim(),
  baseUrl: input.baseUrl.trim(),
  model: input.model.trim(),
  temperature: input.temperature,
  maxTokens: input.maxTokens,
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
  const { profiles, activeId } = useProviders.getState()
  const fields = trimmedInput(input)
  if (id === null) {
    const created: ProviderProfile = {
      id: crypto.randomUUID(),
      ...fields,
      reasoningEffort: DEFAULT_REASONING_EFFORT,
    }
    writeStorage(keyOf(created.id), apiKey)
    setStore({ profiles: [...profiles, created], activeId: activeId ?? created.id })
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
  // Editing endpoint or sampling values must not silently reset the composer's effort choice.
  const updated: ProviderProfile = { id, ...fields, reasoningEffort: current.reasoningEffort }
  setStore({ profiles: profiles.map((entry) => (entry.id === id ? updated : entry)), activeId })
  return updated
}

export const deleteProfile = (id: string): void => {
  const { profiles, activeId } = useProviders.getState()
  const remaining = profiles.filter((entry) => entry.id !== id)
  writeStorage(keyOf(id), null)
  setStore({
    profiles: remaining,
    activeId: activeId === id ? (remaining[0]?.id ?? null) : activeId,
  })
}

export const activateProfile = (id: string): void => {
  const { profiles } = useProviders.getState()
  if (!profiles.some((profile) => profile.id === id)) {
    throw new Error(`Provider profile "${id}" does not exist`)
  }
  setStore({ profiles, activeId: id })
}

/** Sets how much reasoning the named service may spend; the choice is per profile. */
export const setProfileReasoningEffort = (id: string, reasoningEffort: ReasoningEffort): void => {
  const { profiles, activeId } = useProviders.getState()
  if (!profiles.some((profile) => profile.id === id)) {
    throw new Error(`Provider profile "${id}" does not exist`)
  }
  setStore({
    profiles: profiles.map((profile) =>
      profile.id === id ? { ...profile, reasoningEffort } : profile
    ),
    activeId,
  })
}

/** Re-reads the key of a profile; the key lives outside the store because it never enters React state. */
export const readProfileKey = (id: string): string => readStorage(keyOf(id)) ?? ''
