/**
 * OPFS storage for the data bank: one `<id>.json` record plus one `<id>.txt`
 * original per uploaded text file. The id is the content hash, so importing the
 * same bytes twice is idempotent and keeps the first name. Retrieval is lexical
 * only; the vector sidecar the upstream plugin knows is not written.
 */

import { isRecord } from '@dsc/contracts'
import {
  DATA_BANK_CHAT_ATTACH_MAX,
  DATA_BANK_ID_PATTERN,
  DATA_BANK_MAX_BYTES,
  chunkDataBankText,
  dataBankId,
  dataBankIdsOf,
  dataBankMimeOf,
  normalizeDataBankName,
  searchDataBankChunks,
  type DataBankFile,
  type DataBankSearchResult,
} from './data-bank-core.js'
import { ensureDir, joinPath, listNames, readOptional, writeJson } from './store.js'
import type { TavernContext } from './store.js'

const DATA_BANK_DIR = 'data-bank'
const DIRECTORY = /^[0-9a-f]{16}\.(?:json|txt)$/

export interface DataBankRecord extends DataBankFile {
  /** Original UTF-8 text; the search reads the chunks, keep the source for re-delete/export. */
  readonly text: string
}

export interface DataBankSummary {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly createdAt: string
  readonly chunks: number
}

export interface DataBankImportInput {
  readonly name: string
  readonly mime: string | null
  readonly bytes: Uint8Array
}

export interface DataBankImportResult {
  readonly file: DataBankSummary
  /** False when the same content was already stored; the existing record is returned. */
  readonly created: boolean
}

const decoder = new TextDecoder('utf-8', { fatal: true })

const dataBankPath = (ctx: TavernContext, fileName: string): string =>
  joinPath(ctx.root, DATA_BANK_DIR, fileName)

const requireId = (id: string): string => {
  if (!DATA_BANK_ID_PATTERN.test(id)) {
    throw new Error(`Invalid data bank id "${id}": expected 16 lowercase hex characters`)
  }
  return id
}

const summaryOf = (file: DataBankRecord): DataBankSummary => ({
  id: file.id,
  name: file.name,
  mime: file.mime,
  size: file.size,
  createdAt: file.createdAt,
  chunks: file.chunks.length,
})

/** A stored record read defensively; a malformed file is skipped rather than failing the list. */
const parseRecord = (value: unknown, id: string, text: string): DataBankRecord | null => {
  if (!isRecord(value)) {
    return null
  }
  const rawChunks = value['chunks']
  if (!Array.isArray(rawChunks)) {
    return null
  }
  const chunks: { index: number; text: string }[] = []
  for (const entry of rawChunks) {
    if (!isRecord(entry) || typeof entry['index'] !== 'number' || typeof entry['text'] !== 'string') {
      return null
    }
    chunks.push({ index: entry['index'], text: entry['text'] })
  }
  const name = value['name']
  const mime = value['mime']
  const size = value['size']
  const createdAt = value['createdAt']
  if (
    typeof name !== 'string' ||
    typeof mime !== 'string' ||
    typeof size !== 'number' ||
    typeof createdAt !== 'string'
  ) {
    return null
  }
  return { id, name, mime, size, createdAt, chunks, text }
}

const readRecord = async (ctx: TavernContext, id: string): Promise<DataBankRecord | null> => {
  const safe = requireId(id)
  const jsonBytes = await readOptional(ctx.fs, dataBankPath(ctx, `${safe}.json`))
  const textBytes = await readOptional(ctx.fs, dataBankPath(ctx, `${safe}.txt`))
  if (jsonBytes === null || textBytes === null) {
    return null
  }
  const text = decoder.decode(textBytes)
  try {
    return parseRecord(JSON.parse(decoder.decode(jsonBytes)), safe, text)
  } catch {
    // A half-written or hand-edited record is skipped by list/search; the raw
    // files stay on disk so the user can inspect or delete them explicitly.
    return null
  }
}

/** Every stored record, newest first, with malformed pairs left out. */
export const listDataBank = async (ctx: TavernContext): Promise<readonly DataBankSummary[]> => {
  const names = await listNames(ctx.fs, joinPath(ctx.root, DATA_BANK_DIR))
  const ids = [
    ...new Set(
      names
        .filter((name) => name.endsWith('.json') && DIRECTORY.test(name))
        .map((name) => name.slice(0, -'.json'.length))
    ),
  ]
  const records: DataBankRecord[] = []
  for (const id of ids) {
    const record = await readRecord(ctx, id)
    if (record !== null) {
      records.push(record)
    }
  }
  return records
    .sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id)
    )
    .map(summaryOf)
}

/**
 * Stores one UTF-8 text file. The content hash is the identity: the same bytes
 * return the existing record without writing anything, even under a new name.
 */
export const importDataBankText = async (
  ctx: TavernContext,
  input: DataBankImportInput
): Promise<DataBankImportResult> => {
  const name = normalizeDataBankName(input.name)
  if (input.bytes.byteLength > DATA_BANK_MAX_BYTES) {
    throw new Error(
      `Data bank file is ${String(input.bytes.byteLength)} bytes; at most ${String(DATA_BANK_MAX_BYTES)} are allowed`
    )
  }
  const mime = dataBankMimeOf(name, input.mime)
  let text: string
  try {
    text = decoder.decode(input.bytes)
  } catch (error) {
    throw new Error('Data bank file is not UTF-8 text', { cause: error })
  }
  if (text.includes('\u0000')) {
    throw new Error('Data bank file is binary: it contains a NUL byte')
  }
  const id = await dataBankId(input.bytes)
  const existing = await readRecord(ctx, id)
  if (existing !== null) {
    return { file: summaryOf(existing), created: false }
  }
  const record: DataBankRecord = {
    id,
    name,
    mime,
    size: input.bytes.byteLength,
    createdAt: new Date().toISOString(),
    chunks: chunkDataBankText(text),
    text,
  }
  await ensureDir(ctx.fs, joinPath(ctx.root, DATA_BANK_DIR))
  await ctx.writer.write(dataBankPath(ctx, `${id}.txt`), input.bytes)
  await writeJson(ctx.writer, dataBankPath(ctx, `${id}.json`), {
    id: record.id,
    name: record.name,
    mime: record.mime,
    size: record.size,
    createdAt: record.createdAt,
    chunks: record.chunks,
  })
  return { file: summaryOf(record), created: true }
}

/** Removes both files of one record; a missing id is an error, not a silent success. */
export const deleteDataBank = async (ctx: TavernContext, id: string): Promise<void> => {
  const safe = requireId(id)
  const existed = (await readOptional(ctx.fs, dataBankPath(ctx, `${safe}.json`))) !== null
  if (!existed) {
    throw new Error(`Data bank file not found: ${safe}`)
  }
  await ctx.fs.unlink(dataBankPath(ctx, `${safe}.json`))
  await ctx.fs.unlink(dataBankPath(ctx, `${safe}.txt`))
}

/** The records a search is allowed to see; missing ids are skipped, not invented. */
const filesForSearch = async (
  ctx: TavernContext,
  ids: readonly string[] | null
): Promise<readonly DataBankFile[]> => {
  if (ids === null) {
    const names = await listNames(ctx.fs, joinPath(ctx.root, DATA_BANK_DIR))
    const records: DataBankFile[] = []
    for (const name of names) {
      if (!name.endsWith('.json') || !DIRECTORY.test(name)) {
        continue
      }
      const record = await readRecord(ctx, name.slice(0, -'.json'.length))
      if (record !== null) {
        records.push(record)
      }
    }
    return records
  }
  const records: DataBankFile[] = []
  for (const id of ids.slice(0, DATA_BANK_CHAT_ATTACH_MAX)) {
    if (!DATA_BANK_ID_PATTERN.test(id)) {
      continue
    }
    const record = await readRecord(ctx, id)
    if (record !== null) {
      records.push(record)
    }
  }
  return records
}

/** Lexical search over every stored file, or only the ids a chat attached. */
export const searchDataBank = async (
  ctx: TavernContext,
  query: string,
  limit: number,
  ids: readonly string[] | null
): Promise<DataBankSearchResult> => {
  const records = await filesForSearch(ctx, ids)
  return searchDataBankChunks(query, records, limit)
}

/** The attachment ids stored on one chat; a chat without the key has none. */
export const chatDataBankIds = (metadata: Readonly<Record<string, unknown>>): readonly string[] =>
  dataBankIdsOf(metadata)
