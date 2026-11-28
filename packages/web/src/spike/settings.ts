import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/** Persisted shape for the single OpenAI-compatible provider record. */
export interface ProviderSettings {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
  readonly temperature: number
  readonly maxTokens: number
}

/** Form defaults; used when the store holds no record yet. */
export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4.1-mini',
  apiKey: '',
  temperature: 0.7,
  maxTokens: 512,
}

const DATABASE_NAME = 'dsc-settings'
const DATABASE_VERSION = 1
const STORE_NAME = 'provider'
/** The store uses out-of-line keys; this is the only record key we ever write. */
const RECORD_KEY = 'openai-compatible'

interface SettingsSchema extends DBSchema {
  provider: {
    key: string
    value: ProviderSettings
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

/** Strict guard: a damaged record falls back to defaults instead of half-mixed values. */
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

/** Reads the stored provider settings, falling back to defaults when nothing was saved. */
export const loadProviderSettings = async (): Promise<ProviderSettings> => {
  const database = await openSettingsDatabase()
  const stored: unknown = await database.get(STORE_NAME, RECORD_KEY)
  return isProviderSettings(stored) ? stored : DEFAULT_PROVIDER_SETTINGS
}

/** Persists the provider settings under the single `openai-compatible` record key. */
export const saveProviderSettings = async (settings: ProviderSettings): Promise<void> => {
  const database = await openSettingsDatabase()
  await database.put(STORE_NAME, settings, RECORD_KEY)
}
