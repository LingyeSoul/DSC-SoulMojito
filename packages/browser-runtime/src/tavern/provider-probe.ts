/**
 * `provider.models`: the model ids of an OpenAI-compatible endpoint, read with
 * `GET <baseUrl>/models`. Every failure names the URL, the status and an
 * excerpt of the body. The API key never reaches a log line or an error
 * message: it is redacted from any body excerpt.
 */

import type { OpenAiCompatibleProvider } from '@dsc/contracts'
import type { Decoder } from '../protocol/decode.js'
import { array, DecodeError, object, string } from '../protocol/decode.js'
import { parseAgentProvider } from '../protocol/provider.js'

const EXCERPT_LENGTH = 300
const REDACTED = '[redacted]'

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** An OpenAI-compatible provider; any other provider kind is rejected naming it. */
export const openAiCompatibleProviderSchema: Decoder<OpenAiCompatibleProvider> = {
  read: (input, path) => {
    let provider
    try {
      provider = parseAgentProvider(input)
    } catch (error) {
      throw new DecodeError(path, errorText(error))
    }
    if (provider.kind !== 'openai-compatible') {
      throw new DecodeError(path, `an OpenAI-compatible provider, not "${provider.kind}"`)
    }
    return provider
  },
}

/** `<baseUrl>` without its trailing slashes, plus `/models`. */
export const modelsUrlOf = (baseUrl: string): string => `${baseUrl.replace(/\/+$/, '')}/models`

const modelsPayloadSchema = object({ data: array(object({ id: string })) })

/** The start of a response body, with the API key removed should the server echo it. */
const excerptOf = (body: string, secret: string): string => {
  const excerpt = body.slice(0, EXCERPT_LENGTH)
  return secret === '' ? excerpt : excerpt.split(secret).join(REDACTED)
}

/** A fetch error with the socket error `fetch` wraps in `cause`, e.g. `fetch failed (connect ECONNREFUSED)`. */
const causeOf = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error)
  }
  const cause = 'cause' in error ? error.cause : undefined
  if (cause instanceof Error && cause.message !== '' && cause.message !== error.message) {
    return `${error.message} (${cause.message})`
  }
  return error.message
}

const reachFailure = (url: string, cause: string): Error =>
  new Error(
    `Could not reach ${url}: ${cause}. Check the base URL and that the endpoint allows browser requests (CORS).`
  )

export interface ModelListRequest {
  readonly provider: OpenAiCompatibleProvider
  readonly fetchImpl: typeof fetch
  readonly timeoutMs: number
}

/** Sorted unique model ids of the endpoint; fails with a specific message, never an empty list. */
export const listProviderModels = async (request: ModelListRequest): Promise<readonly string[]> => {
  const { provider, fetchImpl, timeoutMs } = request
  const url = modelsUrlOf(provider.baseUrl)
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    let response: Response
    let body: string
    try {
      response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${provider.apiKey}` },
        signal: controller.signal,
      })
      body = await response.text()
    } catch (error) {
      throw reachFailure(
        url,
        timedOut ? `the request timed out after ${String(timeoutMs)} ms` : causeOf(error)
      )
    }
    const excerpt = excerptOf(body, provider.apiKey)
    if (!response.ok) {
      throw new Error(`Listing models failed: HTTP ${String(response.status)} ${response.statusText}: ${excerpt}`)
    }
    let payload: { readonly data: readonly { readonly id: string }[] }
    try {
      payload = modelsPayloadSchema.read(JSON.parse(body), 'models')
    } catch (error) {
      const reason = error instanceof DecodeError ? `an unexpected payload: ${error.message}` : 'invalid JSON'
      throw new Error(`Listing models failed: ${url} returned ${reason}: ${excerpt}`, { cause: error })
    }
    return [...new Set(payload.data.map((model) => model.id).filter((id) => id !== ''))].sort()
  } finally {
    clearTimeout(timer)
  }
}
