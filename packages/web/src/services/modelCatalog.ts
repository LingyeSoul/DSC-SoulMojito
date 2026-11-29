import type { Catalog, Model, Provider } from '@opencode-ai/models'
import type { ReasoningEffort } from '@dsc/contracts'
import {
  DEFAULT_REASONING_OPTIONS,
  REASONING_EFFORTS,
  type ProviderModel,
} from './provider.js'

const MATCH_THRESHOLD = 60
const UNKNOWN_SUPPORTS_REASONING = true

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const afterProvider = (value: string): string => {
  const slash = value.lastIndexOf('/')
  return slash === -1 ? value : value.slice(slash + 1)
}

const withoutVersionSuffix = (value: string): string =>
  value
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/-(?:latest|preview|free)$/, '')

/** Every spelling worth comparing: raw, without a provider prefix, without a version suffix. */
const variants = (value: string): string[] => {
  const full = normalize(value)
  const short = normalize(afterProvider(value))
  return [...new Set([full, withoutVersionSuffix(full), short, withoutVersionSuffix(short)])].filter(
    (variant) => variant !== ''
  )
}

const tokenOverlap = (left: string, right: string): number => {
  const wanted = left.split('-').filter((token) => token !== '')
  const available = new Set(right.split('-').filter((token) => token !== ''))
  return wanted.length === 0
    ? 0
    : wanted.filter((token) => available.has(token)).length / wanted.length
}

const scorePair = (query: string, candidate: string): number => {
  if (query === candidate) {
    return 100
  }
  const queryBare = withoutVersionSuffix(query)
  const candidateBare = withoutVersionSuffix(candidate)
  if (queryBare === candidateBare) {
    return 94
  }
  const overlap = tokenOverlap(query, candidate)
  if (query.endsWith(candidate) || candidate.endsWith(query)) {
    return overlap === 1 ? 78 : 0
  }
  if (query.includes(candidate) || candidate.includes(query)) {
    // A short fragment such as "custom" inside "my-custom-model" is too weak on its own.
    return Math.min(query.length, candidate.length) >= 8 && overlap === 1 ? 66 : 0
  }
  if (overlap === 1 && query.split('-').length >= 2) {
    return 62
  }
  return overlap >= 0.75 ? 46 : 0
}

const scoreAll = (query: readonly string[], candidate: readonly string[]): number => {
  let best = 0
  for (const left of query) {
    for (const right of candidate) {
      best = Math.max(best, scorePair(left, right))
    }
  }
  return best
}

const hostnameOf = (value: string): string | null => {
  try {
    return new URL(value).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** A provider whose own API host matches the endpoint wins ties against the same model elsewhere. */
const providerBoost = (provider: Provider, host: string | null, query: string): number => {
  let boost = 0
  if (host !== null) {
    const apiHost = provider.api === undefined ? null : hostnameOf(provider.api)
    if (apiHost === host) {
      boost += 30
    } else {
      const hostParts = new Set(host.split(/[.-]/))
      if (hostParts.has(provider.id)) {
        boost += 12
      }
    }
  }
  const normalizedQuery = normalize(query)
  if (
    normalizedQuery === provider.id ||
    normalizedQuery.startsWith(`${provider.id}-`) ||
    normalizedQuery.startsWith(`${provider.id}/`)
  ) {
    boost += 16
  }
  return boost
}

interface CatalogHit {
  readonly provider: Provider
  readonly model: Model
  readonly score: number
}

const bestCatalogHit = (
  catalog: Catalog,
  modelId: string,
  baseUrl: string
): CatalogHit | null => {
  const host = hostnameOf(baseUrl)
  const query = variants(modelId)
  let best: CatalogHit | null = null
  for (const provider of Object.values(catalog.providers)) {
    const boost = providerBoost(provider, host, modelId)
    for (const model of Object.values(provider.models)) {
      const candidate = variants(model.id)
      if (model.canonical_model_id !== undefined) {
        candidate.push(...variants(model.canonical_model_id))
      }
      candidate.push(...variants(model.name))
      const raw = scoreAll(query, candidate)
      if (raw === 0) {
        continue
      }
      const canonicalBoost =
        model.canonical_model_id === undefined
          ? 0
          : model.canonical_model_id.startsWith(`${provider.id}/`)
            ? 18
            : -12
      const score = raw + boost + canonicalBoost + (model.status === 'deprecated' ? -8 : 0)
      if (score < MATCH_THRESHOLD) {
        continue
      }
      if (
        best === null ||
        score > best.score ||
        (score === best.score && `${provider.id}/${model.id}` < `${best.provider.id}/${best.model.id}`)
      ) {
        best = { provider, model, score }
      }
    }
  }
  return best
}

const EFFORT_ALIASES: Readonly<Record<string, ReasoningEffort>> = {
  none: 'off',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
}

/** The effort levels the upstream catalog exposes, always including the option to send none. */
const reasoningOptionsOf = (model: Model): readonly ReasoningEffort[] => {
  if (!model.reasoning) {
    return ['off']
  }
  const declared = model.reasoning_options ?? []
  if (declared.length === 0) {
    return DEFAULT_REASONING_OPTIONS
  }
  const selected = new Set<ReasoningEffort>(['off'])
  let sawEffort = false
  let sawToggle = false
  for (const option of model.reasoning_options ?? []) {
    if (option.type === 'effort') {
      sawEffort = true
      for (const value of option.values) {
        const level = value === null ? 'off' : EFFORT_ALIASES[value]
        if (level !== undefined) {
          selected.add(level)
        }
      }
    } else if (option.type === 'toggle') {
      sawToggle = true
      selected.add('high')
    }
  }
  // A model that exposes only a token budget cannot express an effort level here;
  // keep the legacy scale instead of pretending it has no thinking support.
  return sawEffort || sawToggle
    ? REASONING_EFFORTS.filter((level) => selected.has(level))
    : DEFAULT_REASONING_OPTIONS
}

const capabilitiesOf = (
  hit: CatalogHit
): Pick<
  ProviderModel,
  'supportsImages' | 'supportsReasoning' | 'reasoningOptions' | 'contextWindow' | 'maxOutputTokens' | 'catalogId'
> => {
  const reasoningOptions = reasoningOptionsOf(hit.model)
  const supportsReasoning = reasoningOptions.length > 1
  return {
    supportsImages: hit.model.attachment || hit.model.modalities.input.includes('image'),
    supportsReasoning,
    reasoningOptions: supportsReasoning ? reasoningOptions : ['off'],
    contextWindow: hit.model.limit.context,
    maxOutputTokens: hit.model.limit.output,
    catalogId: `${hit.provider.id}/${hit.model.id}`,
  }
}

let catalogPromise: Promise<Catalog> | null = null

/** Loads the models.dev snapshot once; the data lives in its own async chunk. */
export const loadModelCatalog = (): Promise<Catalog> => {
  if (catalogPromise === null) {
    catalogPromise = import('@opencode-ai/models/snapshot').then(({ providers, models }) => ({
      providers,
      models,
    }))
  }
  return catalogPromise
}

/**
 * Matches an endpoint model id against models.dev. Known catalog entries contribute
 * image/reasoning/context capabilities; unknown custom ids stay user-editable and
 * keep thinking available so an older custom model does not lose its slider.
 */
export const matchModel = async (modelId: string, baseUrl: string): Promise<ProviderModel> => {
  const id = modelId.trim()
  if (id === '') {
    throw new Error('Cannot match an empty model id')
  }
  const catalog = await loadModelCatalog()
  const hit = bestCatalogHit(catalog, id, baseUrl)
  if (hit === null) {
    return {
      id,
      name: id,
      supportsImages: false,
      supportsReasoning: UNKNOWN_SUPPORTS_REASONING,
      reasoningOptions: DEFAULT_REASONING_OPTIONS,
      reasoningEffort: 'off',
      contextWindow: null,
      maxOutputTokens: null,
      catalogId: null,
    }
  }
  return {
    id,
    name: hit.model.name,
    reasoningEffort: 'off',
    ...capabilitiesOf(hit),
  }
}