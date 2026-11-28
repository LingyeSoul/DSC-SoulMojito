import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import { isRecord } from '@dsc/contracts'
import type { AtomicWriter } from '../fs/atomic.js'
import { hashBytes } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { splitPath } from '../fs/types.js'

interface WriteDetails {
  readonly path: string
  readonly bytes: number
}

interface ReadDetails {
  readonly path: string
  readonly bytes: number
}

interface HashDetails {
  readonly sha256: string
  readonly bytes: number
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const requireString = (params: unknown, field: string, toolName: string): string => {
  if (!isRecord(params) || typeof params[field] !== 'string' || params[field].length === 0) {
    throw new Error(`${toolName}: parameter "${field}" must be a non-empty string`)
  }
  return params[field]
}

const scopedPath = (basePath: string, relative: string): string => {
  const segments = splitPath(relative)
  if (segments.length === 0) {
    throw new Error(`Invalid relative path: ${relative}`)
  }
  return `${basePath}/${segments.join('/')}`
}

const contentResult = <TDetails>(text: string, details: TDetails): AgentToolResult<TDetails> => ({
  content: [{ type: 'text', text }],
  details,
})

export interface StoreTools {
  readonly tools: AgentTool<object, WriteDetails | ReadDetails | HashDetails>[]
}

export const createStoreTools = (
  fs: TavernFs,
  writer: AtomicWriter,
  basePath: string
): StoreTools => {
  const write: AgentTool<object, WriteDetails> = {
    name: 'store_write',
    label: 'Store write',
    description: 'Atomically writes UTF-8 text under the run-scoped store directory.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path, for example agent/note.txt' },
        text: { type: 'string', description: 'UTF-8 text to persist' },
      },
      required: ['path', 'text'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const path = scopedPath(basePath, requireString(params, 'path', 'store_write'))
      const text = requireString(params, 'text', 'store_write')
      const bytes = encoder.encode(text)
      const parent = path.split('/').slice(0, -1).join('/')
      if (parent.length > 0) {
        await fs.mkdir(parent)
      }
      await writer.write(path, bytes)
      return contentResult(`Wrote ${bytes.length} bytes to ${path}`, { path, bytes: bytes.length })
    },
  }

  const read: AgentTool<object, ReadDetails> = {
    name: 'store_read',
    label: 'Store read',
    description: 'Reads UTF-8 text from the run-scoped store directory.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path, for example agent/note.txt' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const path = scopedPath(basePath, requireString(params, 'path', 'store_read'))
      const bytes = await fs.readFile(path)
      return contentResult(decoder.decode(bytes), { path, bytes: bytes.length })
    },
  }

  const hash: AgentTool<object, HashDetails> = {
    name: 'store_hash',
    label: 'Store hash',
    description: 'Returns the SHA-256 of UTF-8 text without persisting it.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'UTF-8 text to hash' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params) => {
      const text = requireString(params, 'text', 'store_hash')
      const bytes = encoder.encode(text)
      const sha256 = hashBytes(bytes)
      return contentResult(sha256, { sha256, bytes: bytes.length })
    },
  }

  return { tools: [write, read, hash] }
}