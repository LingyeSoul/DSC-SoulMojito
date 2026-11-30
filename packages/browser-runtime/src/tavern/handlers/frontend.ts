/**
 * Frontend document handler: validates the shell's detected documents and
 * returns one sandboxed srcdoc per document. The shell never sees the JSR
 * prelude source; it only receives the assembled HTML.
 */

import {
  array,
  boolean,
  decode,
  integer,
  literal,
  nonEmptyString,
  object,
  record,
  string,
  union,
} from '../../protocol/decode.js'
import type { TavernHandlerTable } from './context.js'
import { buildFrontendDocuments } from '../frontend.js'

const documentSchema = object({
  kind: union([literal('document'), literal('fragment')], '"document" or "fragment"'),
  html: string,
})

const scriptSchema = object({
  id: nonEmptyString,
  name: string,
  info: string,
  content: string,
})

const documentParams = object({
  token: nonEmptyString,
  messageId: integer(-1, 1_000_000_000),
  documents: array(documentSchema),
  scripts: array(scriptSchema),
  scriptHostIndex: integer(-1, 1_000_000_000),
  storageSeed: record(string),
  externalResources: boolean,
  hostBackground: string,
})

export const frontendHandlers: TavernHandlerTable = {
  'frontend.document': async (_ctx, params) => {
    const decoded = decode(params, documentParams, 'frontend.document.params')
    return { documents: buildFrontendDocuments(decoded) }
  },
}
