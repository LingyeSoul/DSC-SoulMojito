/**
 * Test harness for Tavern RPC integration tests: the real `handleTavernRpc`
 * over an in-memory file system, with typed calls and collected chat events.
 */

import type {
  TavernChatEvent,
  TavernMethod,
  TavernParams,
  TavernResult,
  WorkerToMain,
} from '@dsc/contracts'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import type { HostLogger } from '../src/tavern/host-context.js'
import { handleTavernRpc } from '../src/tavern/rpc.js'
import type { TavernContext } from '../src/tavern/store.js'
import { ensureTavernDirs } from '../src/tavern/store.js'

interface Waiting {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
}

export interface LoggedWarning {
  readonly event: string
  readonly fields: Readonly<Record<string, unknown>>
}

export interface Harness {
  readonly context: TavernContext
  /** Sends one request through the real entry and resolves with its typed result. */
  readonly rpc: <M extends TavernMethod>(method: M, params: TavernParams<M>) => Promise<TavernResult<M>>
  /** The chat events posted so far, in order. */
  readonly events: readonly TavernChatEvent[]
  /**
   * Resolves with the first terminal chat event (finished, failed or aborted)
   * not yet returned; the promise rejects when none arrives in time.
   */
  readonly nextTerminal: () => Promise<TavernChatEvent>
  /** Every warning the handlers logged, in order. */
  readonly warnings: readonly LoggedWarning[]
}

const TERMINAL_TYPES = new Set<TavernChatEvent['type']>([
  'tavern.chat.finished',
  'tavern.chat.failed',
  'tavern.chat.aborted',
])

const TERMINAL_TIMEOUT_MS = 10_000

/** A logger that records warnings and reports nothing, so a test can assert on what was skipped. */
const createRecorder = (): { readonly logger: HostLogger; readonly warnings: LoggedWarning[] } => {
  const warnings: LoggedWarning[] = []
  return {
    warnings,
    logger: {
      info: () => undefined,
      warn: (event, fields) => {
        warnings.push({ event, fields })
      },
      error: () => undefined,
    },
  }
}

const isChatEvent = (message: WorkerToMain): message is Extract<WorkerToMain, TavernChatEvent> =>
  message.type === 'tavern.chat.delta' ||
  message.type === 'tavern.chat.tool' ||
  TERMINAL_TYPES.has(message.type as TavernChatEvent['type'])

interface TerminalWaiter {
  readonly resolve: (event: TavernChatEvent) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export const createHarness = async (): Promise<Harness> => {
  const fs = createMemoryFs()
  await fs.mkdir('dsc')
  const writer = createAtomicWriter({
    fs,
    lockManager: createMemoryLockManager(),
    tabId: 'rpc-test',
  })
  const context: TavernContext = { fs, writer, root: 'dsc' }
  await ensureTavernDirs(context)

  const pending = new Map<string, Waiting>()
  const events: TavernChatEvent[] = []
  // Terminal events nobody has asked for yet. An event goes to exactly one place:
  // straight to a waiting caller, or here until the next `nextTerminal`.
  const queuedTerminal: TavernChatEvent[] = []
  const terminalWaiters: TerminalWaiter[] = []
  const recorder = createRecorder()
  let requestId = 0

  const post = (message: WorkerToMain): void => {
    if (message.type === 'tavern.rpc.result') {
      const waiter = pending.get(message.id)
      if (waiter === undefined) {
        return
      }
      pending.delete(message.id)
      if (message.ok) {
        waiter.resolve(message.value)
      } else {
        waiter.reject(new Error(message.error))
      }
      return
    }
    if (!isChatEvent(message)) {
      return
    }
    events.push(message)
    if (!TERMINAL_TYPES.has(message.type)) {
      return
    }
    const waiter = terminalWaiters.shift()
    if (waiter === undefined) {
      queuedTerminal.push(message)
      return
    }
    clearTimeout(waiter.timer)
    waiter.resolve(message)
  }

  const rpc = async <M extends TavernMethod>(
    method: M,
    params: TavernParams<M>
  ): Promise<TavernResult<M>> => {
    const id = `rpc-${requestId++}`
    const waiter = Promise.withResolvers<TavernResult<M>>()
    pending.set(id, {
      resolve: (value) => {
        waiter.resolve(value as TavernResult<M>)
      },
      reject: waiter.reject,
    })
    await handleTavernRpc(
      { type: 'tavern.rpc', protocol: 1, id, method, params },
      { getContext: async () => context, post, logger: recorder.logger }
    )
    return waiter.promise
  }

  const nextTerminal = (): Promise<TavernChatEvent> => {
    const queued = queuedTerminal.shift()
    if (queued !== undefined) {
      return Promise.resolve(queued)
    }
    return new Promise<TavernChatEvent>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = terminalWaiters.findIndex((entry) => entry.resolve === resolve)
        if (index !== -1) {
          terminalWaiters.splice(index, 1)
        }
        reject(new Error(`No terminal chat event arrived within ${String(TERMINAL_TIMEOUT_MS)} ms`))
      }, TERMINAL_TIMEOUT_MS)
      terminalWaiters.push({ resolve, reject, timer })
    })
  }

  return { context, rpc, events, nextTerminal, warnings: recorder.warnings }
}

/** The provider the faux completion answers, so no test reaches the network. */
export const FAUX_PROVIDER = { kind: 'faux', scenario: 'chat' } as const

/** A synthetic card with two greetings; every test builds its chats from it. */
export const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Harness Hero',
    description: 'A synthetic hero for integration tests.',
    personality: 'Direct.',
    scenario: 'A quiet test room.',
    first_mes: 'First opening.',
    alternate_greetings: ['Second opening.'],
    mes_example: '<START>',
    creator: 'fixture',
    tags: ['synthetic'],
  },
} as const

/** The generation parameters every generation method shares. */
export const generationParams = (chatId: string, runId: string) => ({
  runId,
  character: CARD.data.name,
  chatId,
  provider: FAUX_PROVIDER,
  maxContextTokens: 8192,
  maxResponseTokens: 256,
  stream: true,
})
