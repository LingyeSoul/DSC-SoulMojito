/**
 * Public entry of the request assembly. The parts live under `request/`:
 * `assemble.ts` builds the provider messages from raw parts, `stored.ts` reads a
 * stored chat and hands those parts over.
 */

export { buildChatRequest, leadingSystemText } from './request/assemble.js'
export type {
  BuildRequestContext,
  BuildRequestInput,
  BuildRequestResult,
  SamplingConfig,
} from './request/assemble.js'
export type { GenerationMode } from './request/lore-settings.js'
export { buildStoredRequest } from './request/stored.js'
export type { StoredRequest, StoredRequestInput } from './request/stored.js'
