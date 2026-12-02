import type {
  TavernSandboxPresetPrompt,
  TavernSandboxWorldEntry,
  TavernSandboxWrite,
  TavernTemplatePayload,
} from '@dsc/contracts'
import { compileTemplateBody } from './syntax.js'

/** Blocks whose `<%` tags are literal rather than executable. */
export const protectTemplateBlocks = (source: string): string => {
  if (typeof source !== 'string') {
    throw new TypeError('template source must be a string')
  }
  return source
    .replace(/<#escape-ejs>([\s\S]*?)<#\/escape-ejs>/g, (_match, inner: string) => {
      return `<#escape-ejs>${inner.replace(/<%/g, '<%%').replace(/%>/g, '%%>')}<#/escape-ejs>`
    })
    .replace(/<(thinking|think|reasoning)>([\s\S]*?)<\/\1>/g, (match, tag: string, inner: string) => {
      return inner.includes('<%')
        ? `<${tag}>${inner.replace(/<%/g, '<%%').replace(/%>/g, '%%>')}</${tag}>`
        : match
    })
}

export const hasTemplateTag = (source: string): boolean => source.includes('<%')

export const htmlEscape = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

type TemplateFactory = (
  env: Readonly<Record<string, unknown>>,
  append: (value: unknown) => void,
  escape: (value: string) => string
) => Promise<unknown>

const factoryCache = new Map<string, TemplateFactory>()
const FACTORY_CACHE_MAX = 128

/**
 * Compiles with the Function constructor because browsers have no sync vm.
 * This is the local fallback used by unit tests and by callers that never
 * cross the worker boundary. Production renders go through
 * `renderSandboxedTemplate`, which hands the body to the page's opaque-origin
 * iframe sandbox.
 */
const compile = (body: string): TemplateFactory => {
  const cached = factoryCache.get(body)
  if (cached !== undefined) {
    return cached
  }
  const factory = new Function(
    '__env',
    '__append',
    '__escape',
    `return (async function () { with (__env) {\n${body}\n} })()`
  ) as TemplateFactory
  if (factoryCache.size >= FACTORY_CACHE_MAX) {
    const oldest = factoryCache.keys().next().value
    if (oldest !== undefined) {
      factoryCache.delete(oldest)
    }
  }
  factoryCache.set(body, factory)
  return factory
}

export interface RenderTemplateOptions {
  readonly where: string
}

const renderBody = async (
  body: string,
  env: Readonly<Record<string, unknown>>,
  where: string
): Promise<string> => {
  const output: string[] = []
  try {
    const factory = compile(body)
    await factory(
      env,
      (value) => {
        output.push(String(value))
      },
      htmlEscape
    )
    return output.join('')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`template execution failed (${where}): ${message}`, { cause: error })
  }
}

/** Renders ST/JSR EJS source against a flat synchronous environment. */
export const renderTemplate = async (
  source: string,
  env: Readonly<Record<string, unknown>>,
  options: RenderTemplateOptions
): Promise<string> => {
  const body = compileTemplateBody(protectTemplateBlocks(source))
  return renderBody(body, env, options.where)
}

/**
 * Everything an EJS template may read. Deliberately data-only: no provider
 * endpoint, no API key, no functions. Structured cloning this payload is the
 * isolation boundary between the runtime worker and the page sandbox.
 */
export interface TemplateSandboxInput {
  readonly code: string
  readonly where: string
  readonly values: Readonly<Record<string, unknown>>
  readonly variables: Readonly<Record<string, unknown>>
  readonly globalVariables: Readonly<Record<string, unknown>>
  readonly worlds: readonly TavernSandboxWorldEntry[]
  readonly presets: readonly TavernSandboxPresetPrompt[]
  readonly character: unknown
  readonly characterName: string
  /** Only `template.render` persists writes; preset assembly rejects them. */
  readonly allowWrites: boolean
}

export interface TemplateSandboxOutput {
  readonly text: string
  readonly writes: readonly TavernSandboxWrite[]
}

/** The data-only payload shared by the worker, the page and the iframe evaluator. */
export type TemplateSandboxPayload = TavernTemplatePayload

export type TemplateSandboxTransport = (
  payload: TemplateSandboxPayload
) => Promise<TemplateSandboxOutput>

let sandboxTransport: TemplateSandboxTransport | null = null

/**
 * Installs the worker's page-sandbox bridge. Tests and non-worker callers keep
 * the local fallback, so template semantics stay testable without a browser.
 */
export const setTemplateSandboxTransport = (transport: TemplateSandboxTransport | null): void => {
  sandboxTransport = transport
}

const worldEntryOf = (
  worlds: readonly TavernSandboxWorldEntry[],
  title: unknown,
  book: unknown
): string => {
  const selected =
    typeof book === 'string' && book.trim() !== ''
      ? worlds.filter((world) => world.book === book)
      : worlds
  for (const world of selected) {
    if (typeof title === 'number' ? world.uid === title : world.comment === String(title)) {
      return world.content
    }
  }
  return ''
}

const presetPromptOf = (
  presets: readonly TavernSandboxPresetPrompt[],
  name: unknown
): TavernSandboxPresetPrompt | null =>
  presets.find((prompt) => prompt.name === String(name)) ?? null

const characterOf = (input: TemplateSandboxPayload, name: unknown): unknown => {
  const target = typeof name === 'string' && name !== '' && name !== 'current' ? name : input.characterName
  return target === input.characterName ? input.character : null
}

/** Builds the local environment plus the writes it recorded, mirroring the sandbox. */
const templatePathParts = (path: string): readonly string[] =>
  path.match(/[^.[\]]+/g) ?? []

const templateReadPath = (root: unknown, path: string): unknown => {
  let current: unknown = root
  for (const part of templatePathParts(path)) {
    if (current === null || current === undefined) {
      return undefined
    }
    if (Array.isArray(current)) {
      const index = Number(part)
      current = Number.isInteger(index) ? current[index] : undefined
      continue
    }
    if (typeof current !== 'object') {
      return undefined
    }
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

const templateWritePath = (root: Record<string, unknown>, path: string, value: unknown): void => {
  const parts = templatePathParts(path).filter(
    (part) => part !== '__proto__' && part !== 'prototype' && part !== 'constructor'
  )
  if (parts.length === 0) {
    return
  }
  let current: Record<string, unknown> = root
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]
    if (part === undefined) {
      return
    }
    const next = current[part]
    if (next === null || typeof next !== 'object' || Array.isArray(next)) {
      current[part] = {}
    }
    current = current[part] as Record<string, unknown>
  }
  const last = parts.at(-1)
  if (last !== undefined) {
    current[last] = value
  }
}

const localEnvironment = (
  input: TemplateSandboxPayload
): { readonly env: Record<string, unknown>; readonly writes: TavernSandboxWrite[] } => {
  const writes: TavernSandboxWrite[] = []
  const variables: Record<string, unknown> = { ...input.variables }
  const globalVariables: Record<string, unknown> = { ...input.globalVariables }
  const rejectWrite = (name: string): never => {
    throw new Error(`${name} is not available while rendering ${input.where}`)
  }
  const env: Record<string, unknown> = { ...input.values }
  env['variables'] = variables
  if (env['status'] === undefined) {
    env['status'] = variables['status'] ?? variables['stat_data']
  }
  if (env['stat_data'] === undefined) {
    env['stat_data'] = variables['stat_data']
  }
  env['getvar'] = (key: unknown): unknown =>
    key === null || key === undefined ? variables : templateReadPath(variables, String(key))
  env['setvar'] = input.allowWrites
    ? (key: unknown, value: unknown): unknown => {
        const name = String(key)
        templateWritePath(variables, name, value)
        writes.push({ scope: 'chat', name, value })
        return value
      }
    : (): never => rejectWrite('setvar')
  env['getglobalvar'] = (key: unknown): unknown =>
    key === null || key === undefined ? globalVariables : templateReadPath(globalVariables, String(key))
  env['setglobalvar'] = input.allowWrites
    ? (key: unknown, value: unknown): unknown => {
        const name = String(key)
        globalVariables[name] = value
        writes.push({ scope: 'global', name, value })
        return value
      }
    : (): never => rejectWrite('setglobalvar')
  env['getwi'] = (title: unknown, book: unknown): string => worldEntryOf(input.worlds, title, book)
  env['getchar'] = (name: unknown): unknown => characterOf(input, name)
  env['getpreset'] = (name: unknown): TavernSandboxPresetPrompt | null =>
    presetPromptOf(input.presets, name)
  return { env, writes }
}

/**
 * Renders an already-compiled payload through the worker's page-sandbox
 * transport, or locally when none is installed (unit tests, non-worker
 * callers). Provider settings and API keys are structurally absent from
 * {@link TemplateSandboxPayload}.
 */
export const renderPreparedTemplate = async (
  payload: TemplateSandboxPayload
): Promise<TemplateSandboxOutput> => {
  const transport = sandboxTransport
  if (transport !== null) {
    return transport(payload)
  }
  const { env, writes } = localEnvironment(payload)
  const text = await renderBody(payload.body, env, payload.where)
  return { text, writes }
}

/** Compiles `input.code` into the shared payload, then renders it. */
export const renderSandboxedTemplate = async (
  input: TemplateSandboxInput
): Promise<TemplateSandboxOutput> => {
  const body = compileTemplateBody(protectTemplateBlocks(input.code))
  return renderPreparedTemplate({
    body,
    where: input.where,
    values: input.values,
    variables: input.variables,
    globalVariables: input.globalVariables,
    worlds: input.worlds,
    presets: input.presets,
    character: input.character,
    characterName: input.characterName,
    allowWrites: input.allowWrites,
  })
}
