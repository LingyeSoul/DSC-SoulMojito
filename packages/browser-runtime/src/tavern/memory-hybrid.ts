/**
 * Chat-memory retrieval: lexical scoring is the baseline; when the workspace
 * enables embeddings, the current OpenAI-compatible provider is asked for
 * vectors and the two channels are blended. A vector sidecar is a cache, not a
 * second source of truth: stale or corrupt entries are rebuilt from memory text.
 */

import { isRecord } from '@dsc/contracts'
import type { AgentProvider, ChatMemoryView, MemoryEmbeddingSettings } from '@dsc/contracts'
import { trustedFetch } from '../trustedFetch.js'
import { chatStoragePath } from './store.js'
import type { TavernContext } from './store.js'

const EMBED_BATCH_LIMIT = 32
const EMBED_TIMEOUT_MS = 20_000
const encoder = new TextEncoder()
const decoder = new TextDecoder()

interface MemoryVectorEntry {
  readonly id: string
  readonly digest: string
  readonly vector: readonly number[]
}

interface MemoryVectorFile {
  readonly version: 1
  readonly model: string
  readonly entries: readonly MemoryVectorEntry[]
}

export interface MemorySelection {
  /** Memory texts in the order the prompt should receive them. */
  readonly memories: readonly string[]
  /** Non-fatal retrieval problem; the caller reports it as a generation warning. */
  readonly warning: string | null
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')

const digestOf = (text: string): string => {
  // FNV-1a over UTF-16 code units: a cache key for exact text, not a security hash.
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16)
}

const vectorPath = (ctx: TavernContext, character: string, chatId: string): string =>
  `${chatStoragePath(ctx, character, chatId)}.memories.vec.json`

const parseVectorFile = (bytes: Uint8Array): MemoryVectorFile | null => {
  let raw: unknown
  try {
    raw = JSON.parse(decoder.decode(bytes))
  } catch {
    return null
  }
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.model !== 'string' || !Array.isArray(raw.entries)) {
    return null
  }
  const entries: MemoryVectorEntry[] = []
  for (const entry of raw.entries) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.digest !== 'string' || !Array.isArray(entry.vector)) {
      continue
    }
    const vector = entry.vector.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    if (vector.length > 0) {
      entries.push({ id: entry.id, digest: entry.digest, vector })
    }
  }
  return { version: 1, model: raw.model, entries }
}

const readVectors = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<MemoryVectorFile | null> => {
  try {
    return parseVectorFile(await ctx.fs.readFile(vectorPath(ctx, character, chatId)))
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
}

const writeVectors = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  file: MemoryVectorFile
): Promise<void> => {
  await ctx.writer.write(vectorPath(ctx, character, chatId), encoder.encode(`${JSON.stringify(file)}\n`))
}

const numericArray = (value: unknown): readonly number[] | null => {
  if (!Array.isArray(value) || value.length === 0) {
    return null
  }
  const vector = value.filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry))
  return vector.length === value.length ? vector : null
}

const embedTexts = async (
  provider: Extract<AgentProvider, { kind: 'openai-compatible' }>,
  model: string,
  texts: readonly string[],
  fetchImpl: typeof trustedFetch
): Promise<readonly (readonly number[])[]> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), EMBED_TIMEOUT_MS)
  try {
    const baseUrl = provider.baseUrl.replace(/\/+$/, '')
    const response = await fetchImpl(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({ model, input: texts }),
      signal: controller.signal,
    })
    const body = await response.text()
    if (!response.ok) {
      throw new Error(
        `embedding request failed: HTTP ${String(response.status)} ${response.statusText}; body: ${body.slice(0, 300)}`
      )
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch (error) {
      throw new Error('embedding response is not JSON', { cause: error })
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.data)) {
      throw new Error('embedding response has no data array')
    }
    const vectors = parsed.data.map((entry) => (isRecord(entry) ? numericArray(entry.embedding) : null))
    if (vectors.some((vector) => vector === null)) {
      throw new Error('embedding response contains a malformed vector')
    }
    return vectors as readonly (readonly number[])[]
  } finally {
    clearTimeout(timer)
  }
}

const cosineSimilarity = (left: readonly number[], right: readonly number[]): number => {
  if (left.length === 0 || left.length !== right.length) {
    return 0
  }
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  return leftNorm === 0 || rightNorm === 0 ? 0 : dot / Math.sqrt(leftNorm * rightNorm)
}

/** Query/reference tokens: ASCII words and CJK characters plus bigrams. */
const tokensOf = (text: string): readonly string[] => {
  const normalized = text.toLocaleLowerCase()
  const tokens: string[] = normalized.match(/[a-z0-9_]+/g) ?? []
  for (const run of normalized.match(/[\u3400-\u9fff]+/g) ?? []) {
    if (run.length === 1) {
      tokens.push(run)
      continue
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.push(`${run[index] ?? ''}${run[index + 1] ?? ''}`)
    }
  }
  return tokens
}

const lexicalScore = (queryTokens: readonly string[], text: string): number => {
  if (queryTokens.length === 0) {
    return 0
  }
  const target = new Set(tokensOf(text))
  let hits = 0
  for (const token of queryTokens) {
    if (target.has(token)) {
      hits += 1
    }
  }
  return hits / queryTokens.length
}

const lexicalOrder = (
  memories: readonly ChatMemoryView[],
  query: string,
  limit: number
): readonly ChatMemoryView[] => {
  const queryTokens = tokensOf(query)
  return [...memories]
    .map((memory) => ({ memory, score: lexicalScore(queryTokens, memory.text) }))
    .sort((left, right) => right.score - left.score || right.memory.createdAt.localeCompare(left.memory.createdAt))
    .slice(0, limit)
    .map((entry) => entry.memory)
}

export interface MemorySelectionInput {
  readonly ctx: TavernContext
  readonly character: string
  readonly chatId: string
  readonly provider: AgentProvider
  readonly settings: MemoryEmbeddingSettings
  readonly memories: readonly ChatMemoryView[]
  readonly query: string
  readonly limit: number
  /** Test seam: the worker passes its captured fetch; a test can pass a stand-in. */
  readonly fetchImpl?: typeof trustedFetch
}

/**
 * Selects the memories sent with one request. Disabled embeddings keep every
 * stored memory (the pre-hybrid behaviour); enabled embeddings rank by blended
 * lexical and dense score. Retrieval failures degrade to lexical with a warning.
 */
export const selectMemories = async (input: MemorySelectionInput): Promise<MemorySelection> => {
  const { memories } = input
  if (memories.length === 0) {
    return { memories: [], warning: null }
  }
  if (!input.settings.enabled) {
    return { memories: memories.map((memory) => memory.text), warning: null }
  }
  if (input.settings.model.trim() === '') {
    return {
      memories: lexicalOrder(memories, input.query, input.limit).map((memory) => memory.text),
      warning: 'Memory embeddings are enabled without a model; lexical retrieval was used.',
    }
  }
  if (input.provider.kind !== 'openai-compatible') {
    return {
      memories: lexicalOrder(memories, input.query, input.limit).map((memory) => memory.text),
      warning: 'Memory embeddings need an OpenAI-compatible chat provider; lexical retrieval was used.',
    }
  }
  const model = input.settings.model.trim()
  const fetchImpl = input.fetchImpl ?? trustedFetch
  try {
    const cached = await readVectors(input.ctx, input.character, input.chatId)
    const byId = new Map<string, MemoryVectorEntry>()
    if (cached !== null && cached.model === model) {
      for (const entry of cached.entries) {
        byId.set(entry.id, entry)
      }
    }
    const stale = memories
      .filter((memory) => byId.get(memory.id)?.digest !== digestOf(memory.text))
      .slice(0, EMBED_BATCH_LIMIT)
    if (stale.length > 0) {
      const vectors = await embedTexts(input.provider, model, stale.map((memory) => memory.text), fetchImpl)
      for (const [index, memory] of stale.entries()) {
        const vector = vectors[index]
        if (vector !== undefined) {
          byId.set(memory.id, { id: memory.id, digest: digestOf(memory.text), vector })
        }
      }
      await writeVectors(input.ctx, input.character, input.chatId, {
        version: 1,
        model,
        entries: memories.flatMap((memory) => {
          const entry = byId.get(memory.id)
          return entry === undefined ? [] : [entry]
        }),
      })
    }
    const queryTokens = tokensOf(input.query)
    const queryVector =
      input.query.trim() === '' ? null : (await embedTexts(input.provider, model, [input.query], fetchImpl))[0] ?? null
    const ranked = memories
      .map((memory) => {
        const vector = byId.get(memory.id)?.vector
        const dense = queryVector === null || vector === undefined ? 0 : (cosineSimilarity(queryVector, vector) + 1) / 2
        const lexical = lexicalScore(queryTokens, memory.text)
        const score = queryVector === null ? lexical : dense * 0.65 + lexical * 0.35
        return { memory, score }
      })
      .sort((left, right) => right.score - left.score || right.memory.createdAt.localeCompare(left.memory.createdAt))
      .slice(0, input.limit)
      .map((entry) => entry.memory.text)
    return { memories: ranked, warning: null }
  } catch (error) {
    return {
      memories: lexicalOrder(memories, input.query, input.limit).map((memory) => memory.text),
      warning: `Memory embeddings failed; lexical retrieval was used: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}