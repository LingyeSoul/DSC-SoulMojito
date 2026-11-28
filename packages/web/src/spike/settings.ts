import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/** Provider fields as edited by the forms; persisted per profile. */
export interface ProviderSettings {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
  readonly temperature: number
  readonly maxTokens: number
}

/** One named OpenAI-compatible provider profile. */
export interface ProviderProfile extends ProviderSettings {
  readonly id: string
  readonly name: string
}

/** Profile fields supplied when creating a new profile; `id` is generated. */
export interface ProviderProfileInput extends ProviderSettings {
  readonly name: string
}

/** Form defaults; used when the store holds no record yet. */
export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4.1-mini',
  apiKey: '',
  temperature: 0.7,
  maxTokens: 512,
}

/** Stable id and display name of the profile that always exists. */
export const DEFAULT_PROFILE_ID = 'default'
export const DEFAULT_PROFILE_NAME = 'Default'

const DATABASE_NAME = 'dsc-settings'
const DATABASE_VERSION = 1
const STORE_NAME = 'provider'
/** Legacy single-record key kept for the pre-profile storage layout. */
const LEGACY_RECORD_KEY = 'openai-compatible'
/** Profile records are namespaced so they can share the legacy object store. */
const PROFILE_KEY_PREFIX = 'profile:'
/** Points at the profile the UI should load first. */
const ACTIVE_PROFILE_KEY = 'active-provider-id'

type StoredProviderRecord = ProviderSettings | ProviderProfile | string

interface SettingsSchema extends DBSchema {
  provider: {
    key: string
    value: StoredProviderRecord
  }
}

let databasePromise: Promise<IDBPDatabase<SettingsSchema>> | null = null

const openSettingsDatabase = (): Promise<IDBPDatabase<SettingsSchema>> => {
  if (databasePromise === null) {
    databasePromise = openDB<SettingsSchema>(DATABASE_NAME, DATABASE_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME)
        }
      },
    })
  }
  return databasePromise
}

/** Strict guard: a damaged legacy record falls back to defaults instead of half-mixed values. */
const isProviderSettings = (value: unknown): value is ProviderSettings => {
  if (value === null || typeof value !== 'object') {
    return false
  }
  const record = value as Readonly<Record<string, unknown>>
  return (
    typeof record['baseUrl'] === 'string' &&
    typeof record['model'] === 'string' &&
    typeof record['apiKey'] === 'string' &&
    typeof record['temperature'] === 'number' &&
    Number.isFinite(record['temperature']) &&
    typeof record['maxTokens'] === 'number' &&
    Number.isFinite(record['maxTokens'])
  )
}

const isProviderProfile = (value: unknown): value is ProviderProfile => {
  if (!isProviderSettings(value)) {
    return false
  }
  const record = value as unknown as Readonly<Record<string, unknown>>
  return typeof record['id'] === 'string' && typeof record['name'] === 'string'
}

const profileKey = (id: string): string => `${PROFILE_KEY_PREFIX}${id}`

/**
 * Guarantees the profile store is usable: seeds the default profile (importing the
 * legacy single record when present) and repairs a missing active-profile pointer.
 */
const ensureProviderProfiles = async (database: IDBPDatabase<SettingsSchema>): Promise<void> => {
  const keys = await database.getAllKeys(STORE_NAME)
  const profileIds = keys
    .filter((key) => key.startsWith(PROFILE_KEY_PREFIX))
    .map((key) => key.slice(PROFILE_KEY_PREFIX.length))
  if (profileIds.length === 0) {
    const legacy: unknown = await database.get(STORE_NAME, LEGACY_RECORD_KEY)
    const base = isProviderSettings(legacy) ? legacy : DEFAULT_PROVIDER_SETTINGS
    const seed: ProviderProfile = {
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
      baseUrl: base.baseUrl,
      model: base.model,
      apiKey: base.apiKey,
      temperature: base.temperature,
      maxTokens: base.maxTokens,
    }
    await database.put(STORE_NAME, seed, profileKey(seed.id))
    await database.put(STORE_NAME, seed.id, ACTIVE_PROFILE_KEY)
    return
  }
  const active: unknown = await database.get(STORE_NAME, ACTIVE_PROFILE_KEY)
  if (typeof active === 'string' && profileIds.includes(active)) {
    return
  }
  const fallback = profileIds.includes(DEFAULT_PROFILE_ID) ? DEFAULT_PROFILE_ID : profileIds[0]
  if (fallback !== undefined) {
    await database.put(STORE_NAME, fallback, ACTIVE_PROFILE_KEY)
  }
}

const sortProfiles = (left: ProviderProfile, right: ProviderProfile): number => {
  if (left.id === right.id) {
    return 0
  }
  if (left.id === DEFAULT_PROFILE_ID) {
    return -1
  }
  if (right.id === DEFAULT_PROFILE_ID) {
    return 1
  }
  return left.name.localeCompare(right.name)
}

/** Lists every profile, default first. Seeds the default profile when the store is empty. */
export const listProviderProfiles = async (): Promise<readonly ProviderProfile[]> => {
  const database = await openSettingsDatabase()
  await ensureProviderProfiles(database)
  const keys = await database.getAllKeys(STORE_NAME)
  const profiles: ProviderProfile[] = []
  for (const key of keys) {
    if (!key.startsWith(PROFILE_KEY_PREFIX)) {
      continue
    }
    const stored: unknown = await database.get(STORE_NAME, key)
    if (isProviderProfile(stored)) {
      profiles.push(stored)
    }
  }
  return profiles.sort(sortProfiles)
}

/** Loads one profile; `null` means the id does not exist. */
export const loadProviderProfile = async (id: string): Promise<ProviderProfile | null> => {
  const database = await openSettingsDatabase()
  await ensureProviderProfiles(database)
  const stored: unknown = await database.get(STORE_NAME, profileKey(id))
  return isProviderProfile(stored) ? stored : null
}

/** Upserts a whole profile record. */
export const saveProviderProfile = async (profile: ProviderProfile): Promise<void> => {
  const database = await openSettingsDatabase()
  await ensureProviderProfiles(database)
  await database.put(STORE_NAME, profile, profileKey(profile.id))
}

/** Creates a profile with a generated id and persists it. */
export const createProviderProfile = async (
  input: ProviderProfileInput
): Promise<ProviderProfile> => {
  const profile: ProviderProfile = {
    id: crypto.randomUUID(),
    name: input.name,
    baseUrl: input.baseUrl,
    model: input.model,
    apiKey: input.apiKey,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
  }
  await saveProviderProfile(profile)
  return profile
}

/**
 * Deletes one profile. The store always keeps at least the default profile, and the
 * active pointer is repaired when it referenced the deleted profile.
 */
export const deleteProviderProfile = async (id: string): Promise<void> => {
  const database = await openSettingsDatabase()
  await database.delete(STORE_NAME, profileKey(id))
  await ensureProviderProfiles(database)
  const profiles = await listProviderProfiles()
  const active = await database.get(STORE_NAME, ACTIVE_PROFILE_KEY)
  const fallback = profiles.find((profile) => profile.id === active) ?? profiles[0]
  if (fallback !== undefined && fallback.id !== active) {
    await database.put(STORE_NAME, fallback.id, ACTIVE_PROFILE_KEY)
  }
}

/** Reads the active profile id, repairing the pointer when it is missing. */
export const loadActiveProviderId = async (): Promise<string> => {
  const database = await openSettingsDatabase()
  await ensureProviderProfiles(database)
  const stored: unknown = await database.get(STORE_NAME, ACTIVE_PROFILE_KEY)
  return typeof stored === 'string' ? stored : DEFAULT_PROFILE_ID
}

/** Persists which profile the UI should load first. */
export const saveActiveProviderId = async (id: string): Promise<void> => {
  const database = await openSettingsDatabase()
  await database.put(STORE_NAME, id, ACTIVE_PROFILE_KEY)
}

/**
 * Legacy single-record reader used by the spike page. It delegates to the default
 * profile so both pages share one source of truth.
 */
export const loadProviderSettings = async (): Promise<ProviderSettings> => {
  const profile = await loadProviderProfile(DEFAULT_PROFILE_ID)
  if (profile === null) {
    return DEFAULT_PROVIDER_SETTINGS
  }
  return {
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: profile.apiKey,
    temperature: profile.temperature,
    maxTokens: profile.maxTokens,
  }
}

/** Legacy single-record writer used by the spike page; writes the default profile. */
export const saveProviderSettings = async (settings: ProviderSettings): Promise<void> => {
  const existing = await loadProviderProfile(DEFAULT_PROFILE_ID)
  await saveProviderProfile({
    id: DEFAULT_PROFILE_ID,
    name: existing !== null ? existing.name : DEFAULT_PROFILE_NAME,
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiKey: settings.apiKey,
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
  })
}
