import {
  PROTOCOL_VERSION,
  type AgentProvider,
  type ChatView,
  type BackupArchiveView,
  type CharacterScriptsView,
  type CharacterView,
  type PresetView,
  type TavernBootstrap,
  type TavernChatEvent,
  type TavernMethod,
  type TavernParams,
  type TavernResult,
  type TavernRpcRequest,
  type WorkerToMain,
  type WorldView,
} from '@dsc/contracts'

/** One in-flight RPC call: resolved by the matching `tavern.rpc.result` message. */
interface PendingRequest {
  readonly resolve: (value: unknown) => void
  readonly reject: (reason: Error) => void
}

type ChatEventListener = (event: TavernChatEvent) => void

let workerInstance: Worker | null = null
let requestCounter = 0
const pending = new Map<string, PendingRequest>()
const chatListeners = new Set<ChatEventListener>()

const settle = (message: WorkerToMain): void => {
  if (message.type !== 'tavern.rpc.result') {
    return
  }
  const entry = pending.get(message.id)
  if (entry === undefined) {
    return
  }
  pending.delete(message.id)
  if (message.ok) {
    entry.resolve(message.value as unknown)
    return
  }
  entry.reject(new Error(message.error))
}

const dispatchChatEvent = (message: WorkerToMain): void => {
  switch (message.type) {
    case 'tavern.chat.delta':
    case 'tavern.chat.finished':
    case 'tavern.chat.aborted':
    case 'tavern.chat.failed':
      for (const listener of [...chatListeners]) {
        listener(message)
      }
      return
    default:
      return
  }
}

const handleMessage = (event: MessageEvent<WorkerToMain>): void => {
  settle(event.data)
  dispatchChatEvent(event.data)
}

/** Lazily creates the single tavern worker; the page never talks to it directly. */
const getWorker = (): Worker => {
  if (workerInstance === null) {
    workerInstance = new Worker(new URL('./workspaceWorker.ts', import.meta.url), { type: 'module' })
    workerInstance.addEventListener('message', handleMessage)
  }
  return workerInstance
}

/**
 * Sends one typed request and resolves with the RPC value.
 * The worker's `value` is untyped on the wire, so the cast is the single place that
 * asserts the frozen `TavernMethodMap` result type.
 */
const request = <M extends TavernMethod>(
  method: M,
  params: TavernParams<M>
): Promise<TavernResult<M>> => {
  requestCounter += 1
  const id = `rpc-${String(requestCounter)}`
  return new Promise<TavernResult<M>>((resolve, reject) => {
    const worker = getWorker()
    pending.set(id, {
      resolve: (value) => {
        resolve(value as TavernResult<M>)
      },
      reject,
    })
    const message: TavernRpcRequest = {
      type: 'tavern.rpc',
      protocol: PROTOCOL_VERSION,
      id,
      method,
      params,
    }
    try {
      worker.postMessage(message)
    } catch (cause) {
      pending.delete(id)
      reject(cause instanceof Error ? cause : new Error(String(cause)))
    }
  })
}

/** Subscribes to streamed chat events; returns an unsubscribe function. */
const subscribeChatEvents = (listener: ChatEventListener): (() => void) => {
  chatListeners.add(listener)
  return () => {
    chatListeners.delete(listener)
  }
}

export const tavernRpc = {
  bootstrap: (): Promise<TavernBootstrap> => request('bootstrap', null),

  importCharacter: (bytes: Uint8Array): Promise<CharacterView> =>
    request('character.import', { bytes }),

  characterRaw: (name: string): Promise<TavernResult<'character.raw'>> =>
    request('character.raw', { name }),

  characterScripts: (name: string): Promise<CharacterScriptsView> =>
    request('character.scripts', { name }),

  characterScriptDocument: (
    name: string,
    scriptId: string,
    token: string
  ): Promise<{ readonly html: string }> =>
    request('character.scriptDocument', { name, scriptId, token }),

  exportBackup: (): Promise<BackupArchiveView> => request('backup.export', null),

  renderTemplate: (
    code: string,
    context: Readonly<Record<string, unknown>>,
    character: string,
    chatId: string
  ): Promise<{ readonly text: string }> =>
    request('template.render', { code, context, character, chatId }),

  scriptGenerate: (
    generationId: string,
    provider: AgentProvider,
    config: Readonly<Record<string, unknown>>,
    character: string,
    chatId: string
  ): Promise<{ readonly text: string }> =>
    request('script.generate', { generationId, provider, config, character, chatId }),

  scriptAbort: (generationId: string): Promise<{ readonly stopped: boolean }> =>
    request('script.abort', { generationId }),

  scriptSlash: (
    command: string,
    character: string,
    chatId: string
  ): Promise<{ readonly output: string }> =>
    request('script.slash', { command, character, chatId }),

  importBackup: (bytes: Uint8Array): Promise<{ readonly imported: number }> =>
    request('backup.import', { bytes, replace: true }),

  importWorld: (name: string, json: Readonly<Record<string, unknown>>): Promise<WorldView> =>
    request('world.import', { name, json }),

  importPreset: (name: string, json: Readonly<Record<string, unknown>>): Promise<PresetView> =>
    request('preset.import', { name, json }),

  exportCharacter: (name: string): Promise<TavernResult<'character.export'>> =>
    request('character.export', { name }),

  exportWorld: (name: string): Promise<TavernResult<'world.export'>> =>
    request('world.export', { name }),

  exportPreset: (name: string): Promise<TavernResult<'preset.export'>> =>
    request('preset.export', { name }),

  createChat: (params: TavernParams<'chat.create'>): Promise<ChatView> =>
    request('chat.create', params),

  listChats: (character: string): Promise<readonly ChatView[]> =>
    request('chat.list', { character }),

  readChat: (character: string, chatId: string): Promise<ChatView> =>
    request('chat.read', { character, chatId }),

  sendChat: (params: TavernParams<'chat.send'>): Promise<null> => request('chat.send', params),

  regenerateChat: (params: TavernParams<'chat.regenerate'>): Promise<null> =>
    request('chat.regenerate', params),

  continueChat: (params: TavernParams<'chat.continue'>): Promise<null> =>
    request('chat.continue', params),

  impersonateChat: (params: TavernParams<'chat.impersonate'>): Promise<null> =>
    request('chat.impersonate', params),

  compactChat: (params: TavernParams<'chat.compact'>): Promise<TavernResult<'chat.compact'>> =>
    request('chat.compact', params),

  swipeChat: (params: TavernParams<'chat.swipe'>): Promise<ChatView> =>
    request('chat.swipe', params),

  abortChat: (runId: string): Promise<null> => request('chat.abort', { runId }),

  subscribeChatEvents,
}
