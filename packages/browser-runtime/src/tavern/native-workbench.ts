/**
 * Native card workbench: one AgentLoop conversation over the asset tools.
 * The agent can inventory, read and *propose* plans; applying a plan remains a
 * user action through `workbench.apply`. Conversation and tool traces persist
 * under `workbench/native.json`.
 */

import { Agent } from '@earendil-works/pi-agent-core'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type {
  AgentProvider,
  WorkbenchAssetKind,
  WorkbenchChatMessageView,
  WorkbenchNativeStateView,
  WorkbenchToolTraceView,
} from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import { createProviderRuntime } from '../agent/providers.js'
import { createToolBudget } from './managed-agent.js'
import { ensureDir, joinPath } from './store.js'
import type { TavernContext } from './store.js'
import {
  listWorkbenchPlans,
  readWorkbenchAsset,
  storeWorkbenchPlan,
  workbenchInventory,
} from './workbench.js'

const VERSION = 1
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const MAX_TOOL_TEXT = 12_000
const MAX_TOOL_CALLS = 8

interface NativeFile {
  readonly version: 1
  readonly messages: readonly WorkbenchChatMessageView[]
}

const nativePath = (ctx: TavernContext): string => joinPath(ctx.root, 'workbench', 'native.json')

const parseFile = (bytes: Uint8Array): NativeFile => {
  let raw: unknown
  try {
    raw = JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error('native workbench file is not valid JSON', { cause })
  }
  if (!isRecord(raw) || raw['version'] !== VERSION || !Array.isArray(raw['messages'])) {
    throw new Error('native workbench file has an unsupported shape')
  }
  return { version: 1, messages: raw['messages'] as WorkbenchChatMessageView[] }
}

const readFile = async (ctx: TavernContext): Promise<NativeFile> => {
  try {
    return parseFile(await ctx.fs.readFile(nativePath(ctx)))
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')) {
      return { version: 1, messages: [] }
    }
    throw error
  }
}

const writeFile = async (ctx: TavernContext, messages: readonly WorkbenchChatMessageView[]): Promise<void> => {
  await ensureDir(ctx.fs, joinPath(ctx.root, 'workbench'))
  await ctx.writer.write(nativePath(ctx), encoder.encode(`${JSON.stringify({ version: VERSION, messages })}\n`))
}

const toolText = (value: string): string => value.length <= MAX_TOOL_TEXT ? value : `${value.slice(0, MAX_TOOL_TEXT)}…`

const textResult = (value: unknown): AgentToolResult<Record<string, never>> => ({
  content: [{ type: 'text', text: toolText(typeof value === 'string' ? value : JSON.stringify(value)) }],
  details: {},
})

const requireAsset = (params: unknown): WorkbenchAssetKind => {
  if (!isRecord(params)) {
    throw new Error('workbench tool arguments must be an object')
  }
  const asset = params['asset']
  if (asset !== 'character' && asset !== 'world' && asset !== 'preset' && asset !== 'mvu') {
    throw new Error('workbench tool asset must be "character", "world", "preset" or "mvu"')
  }
  return asset
}

const requireString = (params: unknown, field: string): string => {
  if (!isRecord(params) || typeof params[field] !== 'string' || params[field].trim() === '') {
    throw new Error(`workbench tool "${field}" must be a non-empty string`)
  }
  return params[field].trim()
}

const optionalCharacter = (params: unknown): string | null => {
  if (!isRecord(params) || params['character'] === undefined || params['character'] === null) {
    return null
  }
  if (typeof params['character'] !== 'string' || params['character'].trim() === '') {
    throw new Error('workbench tool "character" must be a non-empty string or null')
  }
  return params['character'].trim()
}

const toolsOf = (ctx: TavernContext): readonly AgentTool<object>[] => {
  const inventory: AgentTool<object> = {
    name: 'workbench_inventory',
    label: 'Asset inventory',
    description: 'List characters, world books and presets available to edit.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => textResult(await workbenchInventory(ctx)),
  }
  const read: AgentTool<object> = {
    name: 'workbench_read',
    label: 'Read asset',
    description: 'Read one target asset as editable JSON before planning changes.',
    parameters: {
      type: 'object',
      properties: {
        asset: { type: 'string', enum: ['character', 'world', 'preset', 'mvu'] },
        name: { type: 'string' },
      },
      required: ['asset', 'name'],
      additionalProperties: false,
    },
    execute: async (_id, params) =>
      textResult(await readWorkbenchAsset(ctx, requireAsset(params), requireString(params, 'name'))),
  }
  const propose: AgentTool<object> = {
    name: 'workbench_propose',
    label: 'Propose plan',
    description:
      'Propose a plan; fields are validated and stored for user approval. This never writes the asset. For an update, send only changed fields. For world books send {entries:[...]}; for presets send {prompts, prompt_order}.',
    parameters: {
      type: 'object',
      properties: {
        asset: { type: 'string', enum: ['character', 'world', 'preset', 'mvu'] },
        character: { type: ['string', 'null'], description: 'Target name; null creates a new asset (mvu always targets an existing card).' },
        instructions: { type: 'string', description: 'What the user asked for.' },
        fields: { type: 'object', additionalProperties: true },
      },
      required: ['asset', 'character', 'instructions', 'fields'],
      additionalProperties: false,
    },
    execute: async (_id, params) => {
      const asset = requireAsset(params)
      const character = optionalCharacter(params)
      const instructions = requireString(params, 'instructions')
      if (!isRecord(params) || !isRecord(params['fields'])) {
        throw new Error('workbench_propose "fields" must be an object')
      }
      const plan = await storeWorkbenchPlan(ctx, asset, character, instructions, params['fields'])
      return textResult({
        planId: plan.id,
        name: plan.name,
        action: plan.action,
        changes: plan.changes,
      })
    },
  }
  return [inventory, read, propose]
}

const systemPromptOf = (messages: readonly WorkbenchChatMessageView[]): string => {
  const transcript = messages
    .slice(-20)
    .map((message) => `${message.role === 'user' ? 'User' : 'Workbench'}: ${message.text}`)
    .join('\n\n')
    .slice(-12_000)
  return [
    'You are the SoulMojito native card workbench. You help edit character cards, world books and presets through user-approved plans.',
    'Workflow: call workbench_inventory/read when you need current data. When you have a concrete change, call workbench_propose with the exact fields. asset "mvu" converts an existing card and expects {statusTemplate, initialVariables}. Never claim a plan is applied; the user approves it in the panel.',
    'For asset "mvu", statusTemplate must render with initialVariables alone: every initialVariables key is a top-level binding, plus variables (the whole tree), char, user, character, status, stat_data, getvar, getglobalvar, getwi, getchar and getpreset; define any other name inside the template.',
    'Reply briefly. Put the actual proposed changes in the workbench_propose tool, not in prose.',
    transcript === '' ? 'No previous conversation.' : `Previous conversation:\n${transcript}`,
  ].join('\n\n')
}

const finalTextOf = (message: unknown): string => {
  if (!isRecord(message) || !Array.isArray(message['content'])) {
    return ''
  }
  return message['content'].flatMap((block) => {
    if (!isRecord(block) || block['type'] !== 'text' || typeof block['text'] !== 'string') {
      return []
    }
    return [block['text']]
  }).join('')
}

export const readNativeWorkbench = async (ctx: TavernContext): Promise<WorkbenchNativeStateView> => {
  const file = await readFile(ctx)
  return { messages: file.messages, plans: await listWorkbenchPlans(ctx) }
}

export const resetNativeWorkbench = async (ctx: TavernContext): Promise<null> => {
  await writeFile(ctx, [])
  return null
}

export interface NativeWorkbenchRunInput {
  readonly ctx: TavernContext
  readonly provider: AgentProvider
  readonly prompt: string
  readonly maxResponseTokens: number
}

/** Runs one native workbench turn and persists the conversation. */
export const runNativeWorkbench = async (
  input: NativeWorkbenchRunInput
): Promise<WorkbenchNativeStateView> => {
  const current = await readFile(input.ctx)
  const runtime = createProviderRuntime(input.provider)
  const traces: WorkbenchToolTraceView[] = []
  const traceAt = new Map<string, number>()
  const agent = new Agent({
    initialState: {
      systemPrompt: systemPromptOf(current.messages),
      model: runtime.model,
      messages: [],
      tools: [...toolsOf(input.ctx)],
    },
    streamFn: runtime.streamFn,
    toolExecution: 'sequential',
    ...createToolBudget(MAX_TOOL_CALLS),
  })
  const terminal: { text: string } = { text: '' }
  agent.subscribe((event) => {
    if (event.type === 'tool_execution_start') {
      traceAt.set(event.toolCallId, traces.length)
      traces.push({
        toolName: event.toolName,
        args: toolText(JSON.stringify(event.args)),
        result: '',
        isError: false,
      })
      return
    }
    if (event.type === 'tool_execution_end') {
      const entry: WorkbenchToolTraceView = {
        toolName: event.toolName,
        args: traces[traceAt.get(event.toolCallId) ?? -1]?.args ?? '',
        result: toolText(typeof event.result === 'string' ? event.result : JSON.stringify(event.result)),
        isError: event.isError,
      }
      const at = traceAt.get(event.toolCallId)
      if (at === undefined) {
        traces.push(entry)
      } else {
        traces[at] = entry
      }
      return
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      terminal.text = finalTextOf(event.message)
    }
  })
  try {
    await agent.prompt(input.prompt)
  } catch (error) {
    throw new Error(`Native workbench run failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (terminal.text.trim() === '') {
    throw new Error('Native workbench finished without an assistant reply')
  }
  const now = new Date().toISOString()
  const messages: WorkbenchChatMessageView[] = [
    ...current.messages,
    { id: crypto.randomUUID(), role: 'user', text: input.prompt, createdAt: now, tools: [] },
    {
      id: crypto.randomUUID(),
      role: 'assistant',
      text: terminal.text,
      createdAt: new Date().toISOString(),
      tools: traces,
    },
  ]
  await writeFile(input.ctx, messages)
  return { messages, plans: await listWorkbenchPlans(input.ctx) }
}