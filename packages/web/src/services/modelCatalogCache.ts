import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/** The raw models.dev payload kept between page loads. */
export interface CachedModelCatalog {
  readonly payload: string
  readonly etag: string | null
  readonly fetchedAt: number
}

interface ModelCatalogCacheSchema extends DBSchema {
  catalog: {
    key: string
    value: CachedModelCatalog
  }
}

const DB_NAME = 'soulmojito:model-catalog'
const STORE = 'catalog'
const KEY = 'models.dev'

let databasePromise: Promise<IDBPDatabase<ModelCatalogCacheSchema>> | null = null

const database = (): Promise<IDBPDatabase<ModelCatalogCacheSchema>> => {
  if (databasePromise === null) {
    databasePromise = openDB<ModelCatalogCacheSchema>(DB_NAME, 1, {
      upgrade(db) {
        db.createObjectStore(STORE)
      },
    })
  }
  return databasePromise
}

export const readCatalogCache = async (): Promise<CachedModelCatalog | null> => {
  const db = await database()
  const value = await db.get(STORE, KEY)
  if (value === undefined) {
    return null
  }
  if (
    typeof value.payload !== 'string' ||
    typeof value.fetchedAt !== 'number' ||
    (value.etag !== null && typeof value.etag !== 'string')
  ) {
    throw new Error('Stored models.dev cache has an invalid shape')
  }
  return value
}

export const writeCatalogCache = async (payload: string, etag: string | null): Promise<void> => {
  const db = await database()
  await db.put(STORE, { payload, etag, fetchedAt: Date.now() }, KEY)
}

/** A 304 keeps the payload but records that the server confirmed it is current. */
export const touchCatalogCache = async (fetchedAt: number): Promise<void> => {
  const db = await database()
  const value = await db.get(STORE, KEY)
  if (value === undefined) {
    throw new Error('Cannot refresh a models.dev cache entry that does not exist')
  }
  await db.put(STORE, { ...value, fetchedAt }, KEY)
}

export const clearCatalogCache = async (): Promise<void> => {
  const db = await database()
  await db.delete(STORE, KEY)
}
