/**
 * Persistent host-side tables for the sandboxed frontend's virtual IndexedDB.
 *
 * The iframe has an opaque origin and cannot own a real database, so the helper
 * bridge forwards each record here. Small rows live in IndexedDB; rows over
 * 1 MiB live in the Origin Private File System so a 300 MiB asset pack does not
 * hit IndexedDB value limits. Asset-pack databases are shared across cards,
 * matching an origin-wide browser database; other databases stay per card.
 * A page reload keeps both.
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'

interface FrontendIdbSchema extends DBSchema {
  versions: {
    key: [string, string]
    value: { readonly character: string; readonly database: string; readonly version: number }
    indexes: { byCharacter: string }
  }
  stores: {
    key: [string, string, string]
    value: {
      readonly character: string
      readonly database: string
      readonly store: string
      readonly keyPath: string
      readonly indexes: Readonly<Record<string, unknown>>
    }
    indexes: { byDatabase: [string, string]; byCharacter: string }
  }
  records: {
    key: [string, string, string, string | number]
    value: {
      readonly character: string
      readonly database: string
      readonly store: string
      readonly key: string | number
      readonly format: string
      readonly bytes: ArrayBuffer
      /** Caller metadata such as sha256/expiresAt, restored on get. */
      readonly meta?: Readonly<Record<string, unknown>>
      /** Large rows live in the Origin Private File System, not in IndexedDB. */
      readonly storage?: 'idb' | 'opfs'
      /** OPFS file name for a large row. */
      readonly path?: string
    }
    indexes: { byScope: [string, string, string]; byDatabase: [string, string]; byCharacter: string }
  }
}

export interface FrontendIdbOpenResult {
  readonly version: number
  readonly previousVersion: number
  readonly stores: readonly string[]
  readonly storeKeyPaths: Readonly<Record<string, string>>
  readonly storeIndexes: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

export interface FrontendIdbRecord {
  readonly format: string
  readonly bytes: ArrayBuffer
  readonly meta: Readonly<Record<string, unknown>>
}

const DB_NAME = 'soulmojito:frontend-idb'
/**
 * Asset packs are a shared library (the TTK frontend downloads one 300+ MiB
 * pack used by every card), so their virtual database is origin-wide like a
 * real IndexedDB database. Other databases stay scoped to the card.
 */
export const SHARED_FRONTEND_IDB_SCOPE = '*shared*'
export const frontendIdbScope = (character: string, databaseName: string): string =>
  /asset[-_. ]?pack|encrypted[-_. ]?packs/i.test(databaseName) ? SHARED_FRONTEND_IDB_SCOPE : character
/** Asset packs grow to hundreds of megabytes; keep those out of IndexedDB values. */
const OPFS_RECORD_THRESHOLD = 1024 * 1024
const OPFS_DIRECTORY = 'frontend-idb'
let databasePromise: Promise<IDBPDatabase<FrontendIdbSchema>> | null = null

const opfsDirectory = async (): Promise<FileSystemDirectoryHandle> => {
  if (typeof navigator.storage?.getDirectory !== 'function') {
    throw new Error(
      'Frontend IndexedDB rows over 1 MiB need the Origin Private File System; this browser does not expose it'
    )
  }
  return navigator.storage.getDirectory()
}

const recordFileName = async (
  character: string,
  databaseName: string,
  store: string,
  key: string | number
): Promise<string> => {
  const encoded = new TextEncoder().encode(JSON.stringify([character, databaseName, store, key]))
  const digest = await crypto.subtle.digest('SHA-256', encoded)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .concat('.bin')
}

const writeOpfsRecord = async (fileName: string, bytes: ArrayBuffer): Promise<void> => {
  const root = await opfsDirectory()
  const directory = await root.getDirectoryHandle(OPFS_DIRECTORY, { create: true })
  const handle = await directory.getFileHandle(fileName, { create: true })
  const writable = await handle.createWritable()
  try {
    await writable.write(bytes)
  } catch (cause) {
    await writable.abort()
    throw cause
  }
  await writable.close()
}

const readOpfsRecord = async (fileName: string): Promise<ArrayBuffer> => {
  const root = await opfsDirectory()
  const directory = await root.getDirectoryHandle(OPFS_DIRECTORY)
  const handle = await directory.getFileHandle(fileName)
  return (await handle.getFile()).arrayBuffer()
}

const removeOpfsRecord = async (fileName: string): Promise<void> => {
  const root = await opfsDirectory()
  try {
    const directory = await root.getDirectoryHandle(OPFS_DIRECTORY)
    await directory.removeEntry(fileName)
  } catch (cause) {
    // Deleting an already-absent row is idempotent; every other failure is real.
    if (cause instanceof DOMException && cause.name === 'NotFoundError') {
      return
    }
    throw cause
  }
}

const database = (): Promise<IDBPDatabase<FrontendIdbSchema>> => {
  if (databasePromise === null) {
    databasePromise = openDB<FrontendIdbSchema>(DB_NAME, 1, {
      upgrade(db) {
        const versions = db.createObjectStore('versions', { keyPath: ['character', 'database'] })
        versions.createIndex('byCharacter', 'character')
        const stores = db.createObjectStore('stores', { keyPath: ['character', 'database', 'store'] })
        stores.createIndex('byDatabase', ['character', 'database'])
        stores.createIndex('byCharacter', 'character')
        const records = db.createObjectStore('records', {
          keyPath: ['character', 'database', 'store', 'key'],
        })
        records.createIndex('byScope', ['character', 'database', 'store'])
        records.createIndex('byDatabase', ['character', 'database'])
        records.createIndex('byCharacter', 'character')
      },
    })
  }
  return databasePromise
}

/** Loads/creates one virtual database's version and store metadata. */
export const openFrontendIdb = async (
  character: string,
  name: string,
  requested: number
): Promise<FrontendIdbOpenResult> => {
  const db = await database()
  const previousRecord = await db.get('versions', [character, name])
  const previousVersion = previousRecord?.version ?? 0
  const version = Math.max(previousVersion, requested)
  if (version !== previousVersion) {
    await db.put('versions', { character, database: name, version })
  }
  const storeRecords = await db.getAllFromIndex('stores', 'byDatabase', [character, name])
  const storeKeyPaths: Record<string, string> = {}
  const storeIndexes: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const record of storeRecords) {
    storeKeyPaths[record.store] = record.keyPath
    storeIndexes[record.store] = record.indexes
  }
  return {
    version,
    previousVersion,
    stores: storeRecords.map((record) => record.store),
    storeKeyPaths,
    storeIndexes,
  }
}

/** Records or updates one object store's key path and index metadata. */
export const createFrontendIdbStore = async (
  character: string,
  databaseName: string,
  store: string,
  keyPath: string,
  indexes: Readonly<Record<string, unknown>>
): Promise<void> => {
  const db = await database()
  await db.put('stores', {
    character,
    database: databaseName,
    store,
    keyPath,
    indexes,
  })
}

/** Every stored key in one virtual store, in index order. */
export const frontendIdbKeys = async (
  character: string,
  databaseName: string,
  store: string
): Promise<readonly (string | number)[]> => {
  const db = await database()
  const records = await db.getAllFromIndex('records', 'byScope', [character, databaseName, store])
  return records.map((record) => record.key)
}

export const getFrontendIdbRecord = async (
  character: string,
  databaseName: string,
  store: string,
  key: string | number
): Promise<FrontendIdbRecord | undefined> => {
  const db = await database()
  const record = await db.get('records', [character, databaseName, store, key])
  if (record === undefined) {
    return undefined
  }
  const meta = record.meta ?? {}
  if (record.storage === 'opfs' && record.path !== undefined) {
    return { format: record.format, bytes: await readOpfsRecord(record.path), meta }
  }
  return { format: record.format, bytes: record.bytes, meta }
}

export const putFrontendIdbRecord = async (
  character: string,
  databaseName: string,
  store: string,
  key: string | number,
  format: string,
  bytes: ArrayBuffer,
  meta: Readonly<Record<string, unknown>>
): Promise<void> => {
  const db = await database()
  const existing = await db.get('records', [character, databaseName, store, key])
  if (bytes.byteLength >= OPFS_RECORD_THRESHOLD) {
    const fileName = await recordFileName(character, databaseName, store, key)
    await writeOpfsRecord(fileName, bytes)
    try {
      await db.put('records', {
        character,
        database: databaseName,
        store,
        key,
        format,
        bytes: new ArrayBuffer(0),
        meta,
        storage: 'opfs',
        path: fileName,
      })
    } catch (cause) {
      await removeOpfsRecord(fileName)
      throw cause
    }
    return
  }
  if (existing?.storage === 'opfs' && existing.path !== undefined) {
    await removeOpfsRecord(existing.path)
  }
  await db.put('records', {
    character,
    database: databaseName,
    store,
    key,
    format,
    bytes,
    meta,
    storage: 'idb',
  })
}

export const deleteFrontendIdbRecord = async (
  character: string,
  databaseName: string,
  store: string,
  key: string | number
): Promise<void> => {
  const db = await database()
  const record = await db.get('records', [character, databaseName, store, key])
  if (record?.storage === 'opfs' && record.path !== undefined) {
    await removeOpfsRecord(record.path)
  }
  await db.delete('records', [character, databaseName, store, key])
}

export const clearFrontendIdbStore = async (
  character: string,
  databaseName: string,
  store: string
): Promise<void> => {
  const db = await database()
  const tx = db.transaction('records', 'readwrite')
  let cursor = await tx.store.index('byScope').openCursor([character, databaseName, store])
  while (cursor !== null) {
    const record = cursor.value
    if (record.storage === 'opfs' && record.path !== undefined) {
      await removeOpfsRecord(record.path)
    }
    await cursor.delete()
    cursor = await cursor.continue()
  }
  await tx.done
}

/** Drops one virtual database, its metadata and its version. */
export const deleteFrontendIdbDatabase = async (
  character: string,
  databaseName: string
): Promise<void> => {
  const db = await database()
  const records = await db.getAllFromIndex('records', 'byDatabase', [character, databaseName])
  for (const record of records) {
    if (record.storage === 'opfs' && record.path !== undefined) {
      await removeOpfsRecord(record.path)
    }
  }
  const storeKeys = await db.getAllKeysFromIndex('stores', 'byDatabase', [character, databaseName])
  const tx = db.transaction(['records', 'stores', 'versions'], 'readwrite')
  for (const record of records) {
    await tx
      .objectStore('records')
      .delete([record.character, record.database, record.store, record.key])
  }
  for (const key of storeKeys) {
    await tx.objectStore('stores').delete(key)
  }
  await tx.objectStore('versions').delete([character, databaseName])
  await tx.done
}

/** Drops every virtual database owned by one card; used when the card is deleted. */
export const deleteFrontendIdbCharacter = async (character: string): Promise<void> => {
  const db = await database()
  const records = await db.getAllFromIndex('records', 'byCharacter', character)
  for (const record of records) {
    if (record.storage === 'opfs' && record.path !== undefined) {
      await removeOpfsRecord(record.path)
    }
  }
  const storeKeys = await db.getAllKeysFromIndex('stores', 'byCharacter', character)
  const versionKeys = await db.getAllKeysFromIndex('versions', 'byCharacter', character)
  const tx = db.transaction(['records', 'stores', 'versions'], 'readwrite')
  for (const record of records) {
    await tx
      .objectStore('records')
      .delete([record.character, record.database, record.store, record.key])
  }
  for (const key of storeKeys) {
    await tx.objectStore('stores').delete(key)
  }
  for (const key of versionKeys) {
    await tx.objectStore('versions').delete(key)
  }
  await tx.done
}

/** Clears every virtual frontend database, including the shared asset-pack cache. */
export const clearAllFrontendIdb = async (): Promise<void> => {
  if (databasePromise !== null) {
    const db = await databasePromise
    db.close()
    databasePromise = null
  }
  await deleteDB(DB_NAME)
  if (typeof navigator.storage?.getDirectory === 'function') {
    const root = await navigator.storage.getDirectory()
    try {
      await root.removeEntry(OPFS_DIRECTORY, { recursive: true })
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'NotFoundError')) {
        throw cause
      }
    }
  }
}
