import { formatBytes } from './format.js'

/**
 * The largest file the page reads for an import, and the largest backup archive.
 * Both are checked before a byte is read, so a file picked by mistake never fills
 * the page's memory. The runtime bounds an archive once it opens it (see
 * `importTavernBackup`): a single file gets the limit of one archive entry, and a
 * backup, which holds a whole library, twice the runtime's archive total.
 */
export const IMPORT_MAX_BYTES = 64 * 1024 * 1024
const BACKUP_MAX_BYTES = 1024 * 1024 * 1024

/** Throws for a file over `maxBytes`; the message names the file, its size and the limit. */
const refuseOversized = (file: File, maxBytes: number, what: string): void => {
  if (file.size > maxBytes) {
    throw new Error(
      `"${file.name}" is ${formatBytes(file.size)}, over the ${formatBytes(maxBytes)} limit for ${what}`
    )
  }
}

const readBytes = async (file: File): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer())

/** Reads a user-selected file as bytes for an import; an oversized file is refused unread. */
export const readFileBytes = async (file: File): Promise<Uint8Array> => {
  refuseOversized(file, IMPORT_MAX_BYTES, 'an imported file')
  return readBytes(file)
}

/** Reads a backup archive to restore; an oversized archive is refused unread. */
export const readBackupBytes = async (file: File): Promise<Uint8Array> => {
  refuseOversized(file, BACKUP_MAX_BYTES, 'a backup archive')
  return readBytes(file)
}

/** Parses a user-selected JSON file; a byte-order mark and the file name in the error are the only concessions. */
export const readFileJson = async (file: File): Promise<unknown> => {
  refuseOversized(file, IMPORT_MAX_BYTES, 'an imported file')
  const text = (await file.text()).replace(/^\uFEFF/, '')
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new Error(`"${file.name}" is not valid JSON`, { cause })
  }
}

/** True for a JSON object: an array is a list, not a record, whatever `typeof` says. */
export const isJsonObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Parses a user-selected JSON file that must hold an object. The message names
 * what the file was supposed to be, so the user can tell a wrong file from a broken one.
 */
export const readJsonObject = async (file: File, expected: string): Promise<Readonly<Record<string, unknown>>> => {
  const json = await readFileJson(file)
  if (!isJsonObject(json)) {
    throw new Error(`"${file.name}" is not ${expected}: expected a JSON object`)
  }
  return json
}
