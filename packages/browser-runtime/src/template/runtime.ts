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
 * This is not a security boundary: templates must come from user-trusted cards
 * and run in the dedicated worker, never in the page or a privileged context.
 */
const compile = (source: string): TemplateFactory => {
  const cached = factoryCache.get(source)
  if (cached !== undefined) {
    return cached
  }
  const body = compileTemplateBody(protectTemplateBlocks(source))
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
  factoryCache.set(source, factory)
  return factory
}

export interface RenderTemplateOptions {
  readonly where: string
}

/** Renders ST/JSR EJS source against a flat synchronous environment. */
export const renderTemplate = async (
  source: string,
  env: Readonly<Record<string, unknown>>,
  options: RenderTemplateOptions
): Promise<string> => {
  const output: string[] = []
  try {
    const factory = compile(source)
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
    throw new Error(`template execution failed (${options.where}): ${message}`, { cause: error })
  }
}