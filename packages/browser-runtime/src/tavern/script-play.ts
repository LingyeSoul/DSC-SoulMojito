/**
 * Script Play storage and pure helpers: long-form source text is imported as
 * chunked scripts, a card binds at most one script, and each chat records its
 * current segment. The engine injects only the current segment and a short next
 * preview — the script is a reference, never a mandate.
 */

import { isRecord } from '@dsc/contracts'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { decodeCharacterCard, encodeCharacterCardJson, unzipArchive } from '@dsh-soulmojito/format'
import type {
  ScriptDetailView,
  ScriptFormat,
  ScriptProgressView,
  ScriptSummaryView,
} from '@dsc/contracts'
import { replaceCharacterCard } from './characters.js'

import { ensureDir, ensureTavernDirs, joinPath, listCharacterFiles, readCharacterFile, readChat, safeSegment } from './store.js'
import type { TavernContext } from './store.js'

export const SCRIPT_CHUNK_TARGET = 1200
export const SCRIPT_CHUNK_HARD_MAX = 2000
export const SCRIPT_BLOCK_BUDGET = 2400
export const SCRIPT_NEXT_PREVIEW = 600
export const SCRIPT_ADVANCE_COVERAGE = 0.35
export const SCRIPT_ADVANCE_WINDOW = 3
const HIGH_FREQUENCY_THRESHOLD = 3
const TOKEN_PATTERN = /[\p{L}\p{N}]{2,}/gu
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface ScriptChunk {
  readonly index: number
  readonly text: string
}

export interface ScriptRecord {
  readonly name: string
  readonly source: { readonly format: ScriptFormat; readonly importedAt: string }
  readonly chunks: readonly ScriptChunk[]
}

export interface ScriptProgress {
  readonly scriptName: string
  readonly chunkIndex: number
  readonly alignedAt: string
  readonly lastNote?: string
}

/** Splits source text into paragraph-aligned chunks (target 1200, hard max 2000). */
export const chunkScriptText = (content: string): readonly string[] => {
  const units: string[] = []
  for (const paragraph of content.split(/\n[ \t]*\n+/)) {
    const trimmed = paragraph.trim()
    if (trimmed !== '') {
      units.push(...(trimmed.length <= SCRIPT_CHUNK_HARD_MAX ? [trimmed] : splitOversizedParagraph(trimmed)))
    }
  }
  const chunks: string[] = []
  let current = ''
  for (const unit of units) {
    if (current === '') {
      current = unit
    } else if (current.length + 2 + unit.length <= SCRIPT_CHUNK_HARD_MAX) {
      current += `\n\n${unit}`
    } else {
      chunks.push(current)
      current = unit
    }
    if (current.length >= SCRIPT_CHUNK_TARGET) {
      chunks.push(current)
      current = ''
    }
  }
  if (current !== '') {
    chunks.push(current)
  }
  return chunks
}

const splitOversizedParagraph = (paragraph: string): readonly string[] => {
  const pieces: string[] = []
  let rest = paragraph
  while (rest.length > SCRIPT_CHUNK_HARD_MAX) {
    const window = rest.slice(0, SCRIPT_CHUNK_HARD_MAX)
    const boundary = Math.max(
      window.lastIndexOf('. '), window.lastIndexOf('。'), window.lastIndexOf('!'),
      window.lastIndexOf('！'), window.lastIndexOf('?'), window.lastIndexOf('？'),
      window.lastIndexOf(';'), window.lastIndexOf('；'), window.lastIndexOf('\n'),
    )
    const cut = boundary >= 100 ? boundary + 1 : SCRIPT_CHUNK_HARD_MAX
    const piece = rest.slice(0, cut).trim()
    if (piece !== '') {
      pieces.push(piece)
    }
    rest = rest.slice(cut).trim()
  }
  if (rest !== '') {
    pieces.push(rest)
  }
  return pieces
}

const tokensOf = (text: string): readonly string[] => text.toLowerCase().match(TOKEN_PATTERN) ?? []

const distinctiveTokensOf = (chunkText: string): readonly string[] => {
  const counts = new Map<string, number>()
  for (const token of tokensOf(chunkText)) {
    counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  return [...counts.entries()]
    .filter(([, count]) => count < HIGH_FREQUENCY_THRESHOLD)
    .map(([token]) => token)
}

/** True when any of the recent replies covers enough distinctive tokens of the segment. */
export const shouldAdvance = (chunkText: string, assistantMessages: readonly string[]): boolean => {
  const distinctive = distinctiveTokensOf(chunkText)
  if (distinctive.length === 0) {
    return false
  }
  const window = assistantMessages.slice(-SCRIPT_ADVANCE_WINDOW)
  return window.some((message) => {
    const tokens = new Set(tokensOf(message))
    let covered = 0
    for (const token of distinctive) {
      if (tokens.has(token)) {
        covered += 1
      }
    }
    return covered / distinctive.length >= SCRIPT_ADVANCE_COVERAGE
  })
}

/** The injected block: reference framing, current segment, and a next-segment preview. */
export const formatScriptBlock = (chunks: readonly string[], chunkIndex: number): string | undefined => {
  if (chunkIndex < 0 || chunkIndex >= chunks.length) {
    return undefined
  }
  const header =
    'Script reference — the novel segment near the current plot position; the player may follow or deviate; this is reference, not a mandate.'
  const currentLabel = `Current segment ${chunkIndex + 1}/${chunks.length}:`
  const nextLabel = 'Next segment preview:'
  const next = chunks[chunkIndex + 1]?.slice(0, SCRIPT_NEXT_PREVIEW) ?? ''
  const head = `${header}\n\n${currentLabel}\n`
  const tail = next === '' ? '' : `\n\n${nextLabel}\n${next}`
  const marker = '\n[truncated]'
  const current = chunks[chunkIndex] ?? ''
  const bodyBudget = SCRIPT_BLOCK_BUDGET - head.length - tail.length
  const body =
    current.length <= bodyBudget
      ? current
      : `${current.slice(0, Math.max(0, bodyBudget - marker.length))}${marker}`
  return `${head}${body}${tail}`
}

/** Reads a stored progress object; malformed shapes are ignored. */
export const normalizeScriptProgress = (value: unknown): ScriptProgress | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const scriptName = value['scriptName']
  const chunkIndex = value['chunkIndex']
  const alignedAt = value['alignedAt']
  const lastNote = value['lastNote']
  if (typeof scriptName !== 'string' || scriptName.trim() === '') {
    return undefined
  }
  if (typeof chunkIndex !== 'number' || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
    return undefined
  }
  if (typeof alignedAt !== 'string' || alignedAt === '') {
    return undefined
  }
  const note = typeof lastNote === 'string' && lastNote.trim() !== '' ? lastNote.trim().slice(0, 200) : undefined
  return { scriptName, chunkIndex, alignedAt, ...(note === undefined ? {} : { lastNote: note }) }
}

/** The script id bound to one card, under `data.extensions.agentTavern.scriptId`. */
export const boundScriptOf = (card: CharacterCardIR | undefined): string | undefined => {
  const agentTavern = card?.data.extensions['agentTavern']
  if (!isRecord(agentTavern)) {
    return undefined
  }
  const scriptId = agentTavern['scriptId']
  return typeof scriptId === 'string' && scriptId.trim() !== '' ? scriptId.trim() : undefined
}

/* ------------------------------ EPUB ------------------------------ */

const EPUB_LIMITS = { maxEntries: 256, maxFileBytes: 64 * 1024 * 1024, maxTotalBytes: 128 * 1024 * 1024 }

const textOf = (bytes: Uint8Array): string => decoder.decode(bytes)

export const parseEpubText = (buffer: Uint8Array): string => {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error('not a valid EPUB: missing zip magic (PK)')
  }
  let files: Readonly<Record<string, Uint8Array>>
  try {
    files = unzipArchive(buffer, EPUB_LIMITS)
  } catch (cause) {
    throw new Error(`not a valid EPUB: corrupted zip or archive limit exceeded (${cause instanceof Error ? cause.message : String(cause)})`)
  }
  const container = files['META-INF/container.xml']
  if (container === undefined) {
    throw new Error('not a valid EPUB: missing META-INF/container.xml')
  }
  const opfPath = /<rootfile\b[^>]*\bfull-path\s*=\s*"([^"]+)"/i.exec(textOf(container))?.[1]
  if (opfPath === undefined || opfPath.trim() === '') {
    throw new Error('not a valid EPUB: container.xml declares no rootfile full-path')
  }
  const opfBytes = files[opfPath]
  if (opfBytes === undefined) {
    throw new Error(`not a valid EPUB: package document '${opfPath}' not found in zip`)
  }
  const opf = textOf(opfBytes)
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : ''
  const manifest = new Map<string, string>()
  for (const match of opf.matchAll(/<item\b[^>]*>/gi)) {
    const tag = match[0]
    const id = /(?:\b|xml:)id\s*=\s*"([^"]*)"/i.exec(tag)?.[1]
    const href = /\bhref\s*=\s*"([^"]*)"/i.exec(tag)?.[1]
    const mediaType = /\bmedia-type\s*=\s*"([^"]*)"/i.exec(tag)?.[1]
    if (id === undefined || id === '' || href === undefined) {
      continue
    }
    if (mediaType === 'application/xhtml+xml' || mediaType === 'text/html' ||
      (mediaType === undefined && /\.(xhtml|html|htm)$/i.test(href))) {
      manifest.set(id, href)
    }
  }
  const spineBlock = /<spine\b[^>]*>([\s\S]*?)<\/spine>/i.exec(opf)?.[1] ?? ''
  const idrefs = [...spineBlock.matchAll(/<itemref\b[^>]*>/gi)]
    .map((match) => /\bidref\s*=\s*"([^"]*)"/i.exec(match[0])?.[1])
    .filter((idref): idref is string => idref !== undefined && idref !== '')
  const hrefs = (idrefs.length > 0 ? idrefs : [...manifest.keys()])
    .map((idref) => manifest.get(idref))
    .filter((href): href is string => href !== undefined)
    .map((href) => resolveZipPath(opfDir, href))
  const chapters: string[] = []
  for (const href of hrefs) {
    const doc = files[href]
    if (doc === undefined) {
      continue
    }
    const lines = extractXhtmlLines(textOf(doc))
    if (lines.length > 0) {
      chapters.push(lines.join('\n\n'))
    }
  }
  return chapters.join('\n\n')
}

const extractXhtmlLines = (xhtml: string): readonly string[] =>
  xhtml
    .replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>/gi, ' ')
    .replace(/<(head|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|aside|header|footer|nav|figure|figcaption|blockquote|li|ul|ol|dl|dd|dt|tr|table|tbody|thead|pre|h[1-6]|title)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => decodeHtmlEntities(line.replace(/[ \t\u00a0]+/g, ' ')).trim())
    .filter((line) => line !== '')

const decodeHtmlEntities = (text: string): string =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')

const safeCodePoint = (code: number): string =>
  Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''

const resolveZipPath = (opfDir: string, href: string): string => {
  let decoded = href
  try {
    decoded = decodeURIComponent(href)
  } catch {
    // A malformed percent sequence stays literal; the entry lookup will report it.
  }
  const stack: string[] = []
  for (const part of [...opfDir.split('/'), ...decoded.split('/')]) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      stack.pop()
    } else {
      stack.push(part)
    }
  }
  return stack.join('/')
}

/* ------------------------------ IO ------------------------------ */

const scriptRoot = (ctx: TavernContext): string => joinPath(ctx.root, 'scripts')
const scriptDir = (ctx: TavernContext, name: string): string =>
  joinPath(scriptRoot(ctx), safeSegment(name, 'script name'))
const scriptPath = (ctx: TavernContext, name: string): string => joinPath(scriptDir(ctx, name), 'script.json')

const parseScriptRecord = (bytes: Uint8Array, name: string): ScriptRecord => {
  let raw: unknown
  try {
    raw = JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error(`corrupted script record for '${name}'`, { cause })
  }
  if (!isRecord(raw) || typeof raw['name'] !== 'string' || !isRecord(raw['source']) || !Array.isArray(raw['chunks'])) {
    throw new Error(`corrupted script record for '${name}'`)
  }
  const format = raw['source']['format']
  const importedAt = raw['source']['importedAt']
  if ((format !== 'txt' && format !== 'md' && format !== 'epub') || typeof importedAt !== 'string') {
    throw new Error(`corrupted script record for '${name}'`)
  }
  const chunks: ScriptChunk[] = raw['chunks'].map((chunk, index) => {
    if (!isRecord(chunk) || typeof chunk['text'] !== 'string') {
      throw new Error(`corrupted script record for '${name}'`)
    }
    return { index, text: chunk['text'] }
  })
  return { name: raw['name'], source: { format, importedAt }, chunks }
}

const readRecord = async (ctx: TavernContext, name: string): Promise<ScriptRecord | undefined> => {
  try {
    return parseScriptRecord(await ctx.fs.readFile(scriptPath(ctx, name)), name)
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')) {
      return undefined
    }
    throw error
  }
}

const detailOf = (record: ScriptRecord): ScriptDetailView => ({
  name: record.name,
  format: record.source.format,
  importedAt: record.source.importedAt,
  chunkCount: record.chunks.length,
  totalCharacters: record.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0),
  chunks: record.chunks.map((chunk) => ({ index: chunk.index, text: chunk.text })),
})

const summaryOf = (record: ScriptRecord): ScriptSummaryView => ({
  name: record.name,
  format: record.source.format,
  importedAt: record.source.importedAt,
  chunkCount: record.chunks.length,
  totalCharacters: record.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0),
})

export const ensureScriptDirs = async (ctx: TavernContext): Promise<void> => {
  await ensureTavernDirs(ctx)
  await ensureDir(ctx.fs, scriptRoot(ctx))
}

export const importScript = async (
  ctx: TavernContext,
  name: string,
  text: string | null,
  bytes: Uint8Array | null,
  format: ScriptFormat | null
): Promise<ScriptDetailView> => {
  await ensureScriptDirs(ctx)
  const trimmed = name.trim()
  if (trimmed === '') {
    throw new Error('script name is required')
  }
  const hasBytes = bytes !== null
  const resolvedFormat: ScriptFormat = hasBytes ? 'epub' : (format ?? (/\.md$/i.test(trimmed) ? 'md' : 'txt'))
  if (hasBytes && format !== null && format !== 'epub') {
    throw new Error("binary script content requires format 'epub'")
  }
  if (!hasBytes && format === 'epub') {
    throw new Error("format 'epub' requires binary content")
  }
  if (!hasBytes && text === null) {
    throw new Error('script text is required')
  }
  const source = hasBytes ? parseEpubText(bytes) : (text ?? '')
  const chunks = chunkScriptText(source)
  if (chunks.length === 0) {
    throw new Error('script content is empty: no non-empty paragraphs to chunk')
  }
  const record: ScriptRecord = {
    name: trimmed,
    source: { format: resolvedFormat, importedAt: new Date().toISOString() },
    chunks: chunks.map((chunk, index) => ({ index, text: chunk })),
  }
  await ensureDir(ctx.fs, scriptDir(ctx, trimmed))
  await ctx.writer.write(scriptPath(ctx, trimmed), encoder.encode(`${JSON.stringify(record)}\n`))
  return detailOf(record)
}

export const listScripts = async (ctx: TavernContext): Promise<readonly ScriptSummaryView[]> => {
  await ensureScriptDirs(ctx)
  let entries: readonly string[]
  try {
    entries = await ctx.fs.readdir(scriptRoot(ctx))
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')) {
      return []
    }
    throw error
  }
  const summaries: ScriptSummaryView[] = []
  for (const entry of entries) {
    const record = await readRecord(ctx, entry)
    if (record !== undefined) {
      summaries.push(summaryOf(record))
    }
  }
  return summaries.sort((left, right) => left.name.localeCompare(right.name))
}

export const getScript = (ctx: TavernContext, name: string): Promise<ScriptRecord | undefined> =>
  readRecord(ctx, name)

export const scriptBindings = async (ctx: TavernContext): Promise<Readonly<Record<string, string>>> => {
  const bindings: Record<string, string> = {}
  for (const file of await listCharacterFiles(ctx)) {
    const script = boundScriptOf(file.card)
    if (script !== undefined) {
      bindings[file.card.data.name] = script
    }
  }
  return bindings
}

/** Binds one script to a card, or removes the binding; unknown characters fail loudly. */
export const applyScriptBinding = async (
  ctx: TavernContext,
  character: string,
  scriptName: string | null
): Promise<{ readonly scriptId: string | null }> => {
  const file = await readCharacterFile(ctx, character)
  const raw = structuredClone(encodeCharacterCardJson(file.card)) as Record<string, unknown>
  const data = isRecord(raw['data']) ? { ...raw['data'] } : {}
  const extensions = isRecord(data['extensions']) ? { ...data['extensions'] } : {}
  const agentTavern = isRecord(extensions['agentTavern']) ? { ...extensions['agentTavern'] } : {}
  if (scriptName === null || scriptName.trim() === '') {
    delete agentTavern['scriptId']
    if (Object.keys(agentTavern).length === 0) {
      delete extensions['agentTavern']
    } else {
      extensions['agentTavern'] = agentTavern
    }
  } else {
    if ((await readRecord(ctx, scriptName)) === undefined) {
      throw new Error(`script '${scriptName}' not found`)
    }
    agentTavern['scriptId'] = scriptName
    extensions['agentTavern'] = agentTavern
  }
  data['extensions'] = extensions
  raw['data'] = data
  await replaceCharacterCard(ctx, character, decodeCharacterCard(raw))
  return { scriptId: scriptName }
}

export const scriptProgress = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<ScriptProgressView | null> => {
  const log = await readChat(ctx, character, chatId)
  // A group chat is owned by the group, not a card; the latest assistant row
  // names the member whose card carries the binding.
  let cardName = character
  try {
    await readCharacterFile(ctx, cardName)
  } catch {
    const last = [...log.messages].reverse().find((message) => !message.is_user && !message.is_system)
    if (last === undefined || last.name === '') {
      return null
    }
    cardName = last.name
  }
  const file = await readCharacterFile(ctx, cardName)
  const scriptName = boundScriptOf(file.card)
  if (scriptName === undefined) {
    return null
  }
  const record = await getScript(ctx, scriptName)
  if (record === undefined || record.chunks.length === 0) {
    return null
  }
  const progress = normalizeScriptProgress(log.header.chat_metadata['scriptProgress'])
  const chunkIndex =
    progress !== undefined && progress.scriptName === scriptName
      ? Math.min(progress.chunkIndex, record.chunks.length - 1)
      : 0
  const current = record.chunks[chunkIndex]?.text ?? ''
  return {
    scriptName,
    chunkIndex,
    chunkCount: record.chunks.length,
    currentPreview: current.slice(0, 400),
    nextPreview: record.chunks[chunkIndex + 1]?.text.slice(0, 400) ?? '',
    alignedAt: progress?.alignedAt ?? '',
    done: chunkIndex >= record.chunks.length - 1,
  }
}

export interface ScriptBlockInput {
  readonly ctx: TavernContext
  /** Chat owner: a character name or a group name. */
  readonly character: string
  /** The card that answers this turn (the group speaker in a group chat). */
  readonly cardCharacter: string
  readonly chatId: string
  readonly messages: readonly { readonly is_user: boolean; readonly is_system: boolean; readonly mes: string }[]
}

export interface ScriptTurn {
  readonly block: string | undefined
  /** New progress to persist after a successful reply; null when unchanged. */
  readonly progress: ScriptProgress | null
}

/**
 * Computes this turn's block and the progress it would advance to. The caller
 * persists the progress only after the reply is stored, so a failed generation
 * does not silently skip a segment.
 */
export const scriptTurnForTurn = async (input: ScriptBlockInput): Promise<ScriptTurn> => {
  const file = await readCharacterFile(input.ctx, input.cardCharacter)
  const scriptName = boundScriptOf(file.card)
  if (scriptName === undefined) {
    return { block: undefined, progress: null }
  }
  const record = await getScript(input.ctx, scriptName)
  if (record === undefined || record.chunks.length === 0) {
    return { block: undefined, progress: null }
  }
  const log = await readChat(input.ctx, input.character, input.chatId)
  const prior = normalizeScriptProgress(log.header.chat_metadata['scriptProgress'])
  let chunkIndex =
    prior !== undefined && prior.scriptName === scriptName
      ? Math.min(prior.chunkIndex, record.chunks.length - 1)
      : 0
  const replies = input.messages
    .filter((message) => !message.is_user && !message.is_system)
    .slice(-SCRIPT_ADVANCE_WINDOW)
    .map((message) => message.mes)
  if (chunkIndex < record.chunks.length - 1 && shouldAdvance(record.chunks[chunkIndex]?.text ?? '', replies)) {
    chunkIndex += 1
  }
  const changed =
    prior === undefined ||
    prior.scriptName !== scriptName ||
    prior.chunkIndex !== chunkIndex
  const progress = changed
    ? { scriptName, chunkIndex, alignedAt: new Date().toISOString() }
    : null
  return {
    block: formatScriptBlock(record.chunks.map((chunk) => chunk.text), chunkIndex),
    progress,
  }
}

/** The block only; used by previews and tests that do not persist progress. */
export const scriptBlockForTurn = async (input: ScriptBlockInput): Promise<string | undefined> =>
  (await scriptTurnForTurn(input)).block