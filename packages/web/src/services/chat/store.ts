import { create } from 'zustand'
import type { AgentProvider, ChatMessageView, ChatView } from '@dsc/contracts'
import { showToast } from '../../components/base/toastState.js'
import {
  CHAT_CONTEXT_TOKENS,
  CHAT_RESPONSE_TOKENS,
  getAgentProvider,
} from '../tavern/provider.js'
import { tavernRpc } from '../tavern/rpc.js'
import { appendBranch, getVisibleMessages } from './branches.js'
import { clearSentDraft, getDraft } from './drafts.js'
import {
  toSessionSummary,
  type AssistantMessage,
  type Message,
  type Session,
  type SessionSummary,
  type UserMessage,
} from './types.js'

/** Cached chats kept for quick switching; the active and streaming chats are never evicted. */
const SESSION_CACHE_LIMIT = 5
/** Delay between abort retries while a run is still being scheduled inside the worker. */
const ABORT_RETRY_DELAY = 50
const ABORT_RETRY_LIMIT = 40

type Run = {
  runId: string
  sessionId: string
  character: string
  chatId: string
  messageId: string
  text: string
  frame: number
  controller: AbortController
}

type ChatState = {
  ready: boolean
  initError: boolean
  characters: readonly string[]
  activeCharacter: string | null
  /** Session metadata for the active character, newest first. */
  sessions: SessionSummary[]
  sessionCache: Record<string, Session>
  sessionLoadErrors: Record<string, boolean>
  /** null means the welcome view (no Tavern chat selected). */
  activeId: string | null
  /** Chats with a generation in flight, used by the input and messages. */
  streaming: Record<string, AbortController>
}

export const useChatStore = create<ChatState>(() => ({
  ready: false,
  initError: false,
  characters: [],
  activeCharacter: null,
  sessions: [],
  sessionCache: {},
  sessionLoadErrors: {},
  activeId: null,
  streaming: {},
}))

const { getState: get, setState: set } = useChatStore

const sortSessions = (sessions: SessionSummary[]) =>
  [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

const sessionIdOf = (character: string, chatId: string): string => `${character}/${chatId}`

const parseSessionId = (sessionId: string): { character: string; chatId: string } | null => {
  const separator = sessionId.indexOf('/')
  if (separator <= 0 || separator === sessionId.length - 1) {
    return null
  }
  return { character: sessionId.slice(0, separator), chatId: sessionId.slice(separator + 1) }
}

const displayNameOf = (chatId: string): string => chatId.replace(/\.jsonl$/i, '')

const parseTime = (value: string): number => {
  const time = Date.parse(value)
  return Number.isNaN(time) ? 0 : time
}

const chatStem = (name: string): string => {
  const stem = name.replace(/[^A-Za-z0-9@ _.-]/g, '_').slice(0, 60)
  return stem === '' ? 'chat' : stem
}

const createChatId = (character: string): string =>
  `${chatStem(character)} ${new Date().toISOString().replace(/:/g, '-')}.jsonl`

const selectedSwipe = (message: ChatMessageView): number => {
  const count = Math.max(message.swipes.length, 1)
  return Math.min(Math.max(message.swipeId, 0), count - 1)
}

/** Projects a Tavern chat into the chat-demo session shape; swipes become sibling branches. */
const projectChat = (chat: ChatView): Session => {
  const selected = chat.messages.map(
    (message, index) => `m${String(index)}s${String(selectedSwipe(message))}`
  )
  const messages: Message[] = []
  chat.messages.forEach((message, index) => {
    const swipes = message.swipes.length > 0 ? message.swipes : [message.text]
    const createdAt = parseTime(message.sendDate)
    const parentId = index === 0 ? null : (selected[index - 1] ?? null)
    const nextId = selected[index + 1]
    swipes.forEach((text, swipeIndex) => {
      const id = `m${String(index)}s${String(swipeIndex)}`
      const branch = {
        parentId,
        ...(nextId === undefined ? {} : { selectedChildId: nextId }),
      }
      if (message.isUser) {
        const user: UserMessage = {
          id,
          role: 'user',
          content: text,
          files: [],
          createdAt,
          ...branch,
        }
        messages.push(user)
        return
      }
      const reply: AssistantMessage = {
        id,
        role: 'assistant',
        createdAt,
        model: null,
        prefix: true,
        status: 'done',
        blocks: [{ type: 'text', text }],
        ...branch,
      }
      messages.push(reply)
    })
  })
  const times = chat.messages.map((message) => parseTime(message.sendDate))
  const createdAt = times[0] ?? 0
  const updatedAt = times.at(-1) ?? createdAt
  return {
    id: sessionIdOf(chat.character, chat.chatId),
    title: displayNameOf(chat.chatId),
    createdAt,
    updatedAt,
    messages,
    rootMessageId: selected[0] ?? null,
  }
}

const getSession = (id: string): Session | undefined => {
  const cache = get().sessionCache
  return Object.hasOwn(cache, id) ? cache[id] : undefined
}

const updateSession = (id: string, update: (session: Session) => Session) =>
  set((state) => {
    const previous = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
    if (!previous) {
      return state
    }
    const session = update(previous)
    if (session === previous) {
      return state
    }
    return {
      sessionCache: { ...state.sessionCache, [id]: session },
      sessions: sortSessions(
        state.sessions.map((summary) => (summary.id === id ? toSessionSummary(session) : summary))
      ),
    }
  })

const trimSessionCache = () => {
  const state = get()
  const ids = Object.keys(state.sessionCache)
  if (ids.length <= SESSION_CACHE_LIMIT) {
    return
  }
  const removable = ids.filter(
    (id) => id !== state.activeId && !Object.hasOwn(state.streaming, id)
  )
  const evicted = new Set(removable.slice(0, ids.length - SESSION_CACHE_LIMIT))
  if (evicted.size === 0) {
    return
  }
  set({
    sessionCache: Object.fromEntries(
      Object.entries(state.sessionCache).filter(([id]) => !evicted.has(id))
    ),
  })
}

const applyChat = (chat: ChatView): void => {
  const session = projectChat(chat)
  set((state) => {
    // A run can finish after the user switched characters; keep it out of the active list.
    if (state.activeCharacter !== chat.character) {
      return state
    }
    return {
      sessionCache: { ...state.sessionCache, [session.id]: session },
      sessions: sortSessions([
        ...state.sessions.filter((summary) => summary.id !== session.id),
        toSessionSummary(session),
      ]),
    }
  })
  trimSessionCache()
}

const runs = new Map<string, Run>()

const cleanupRun = (runId: string): void => {
  const run = runs.get(runId)
  if (!run) {
    return
  }
  if (run.frame !== 0) {
    cancelAnimationFrame(run.frame)
  }
  runs.delete(runId)
  set((state) => ({
    streaming: Object.fromEntries(
      Object.entries(state.streaming).filter(([id]) => id !== run.sessionId)
    ),
  }))
}

const streamTextInto = (sessionId: string, messageId: string, text: string): void => {
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.id === messageId && message.role === 'assistant'
        ? { ...message, status: 'streaming', blocks: [{ type: 'text', text }] }
        : message
    ),
  }))
}

const scheduleFlush = (run: Run): void => {
  if (run.frame !== 0) {
    return
  }
  run.frame = requestAnimationFrame(() => {
    run.frame = 0
    const current = runs.get(run.runId)
    if (current) {
      streamTextInto(current.sessionId, current.messageId, current.text)
    }
  })
}

const refreshFromDisk = async (run: Run): Promise<void> => {
  try {
    const chat = await tavernRpc.readChat(run.character, run.chatId)
    applyChat(chat)
  } catch (error) {
    showToast({
      key: 'tavernChatReloadFailed',
      params: { message: error instanceof Error ? error.message : String(error) },
      type: 'error',
    })
  }
}

const finishWithChat = (run: Run, chat: ChatView): void => {
  cleanupRun(run.runId)
  applyChat(chat)
}

tavernRpc.subscribeChatEvents((event) => {
  const run = runs.get(event.runId)
  if (!run) {
    return
  }
  switch (event.type) {
    case 'tavern.chat.delta': {
      run.text += event.delta
      scheduleFlush(run)
      return
    }
    case 'tavern.chat.finished': {
      finishWithChat(run, event.chat)
      return
    }
    case 'tavern.chat.aborted': {
      cleanupRun(run.runId)
      if (run.frame !== 0) {
        cancelAnimationFrame(run.frame)
        run.frame = 0
      }
      void refreshFromDisk(run)
      return
    }
    case 'tavern.chat.failed': {
      cleanupRun(run.runId)
      void refreshFromDisk(run)
      showToast({
        key: 'tavernGenerationFailed',
        params: { message: event.message },
        type: 'error',
      })
      return
    }
    default:
      return
  }
})

const loadSessions = async (character: string, selectLatest: boolean): Promise<void> => {
  const chats = await tavernRpc.listChats(character)
  if (get().activeCharacter !== character) {
    return
  }
  const sessions = sortSessions(chats.map((chat) => toSessionSummary(projectChat(chat))))
  set({ sessions, sessionCache: {} })
  const activeId = get().activeId
  if (selectLatest) {
    const latest = sessions[0]
    set({ activeId: latest?.id ?? null })
    if (latest) {
      void ensureSessionLoaded(latest.id)
    }
    return
  }
  if (activeId !== null && !sessions.some((summary) => summary.id === activeId)) {
    set({ activeId: null })
  }
}

const loadWorkspace = async (
  preferredCharacter: string | null,
  selectLatest: boolean
): Promise<void> => {
  const bootstrap = await tavernRpc.bootstrap()
  const names = bootstrap.characters.map((character) => character.name)
  const active =
    preferredCharacter !== null && names.includes(preferredCharacter)
      ? preferredCharacter
      : names.includes(bootstrap.activeCharacter)
        ? bootstrap.activeCharacter
        : (names[0] ?? null)
  set({ characters: names, activeCharacter: active })
  if (active === null) {
    set({ sessions: [], sessionCache: {}, activeId: null })
    return
  }
  await loadSessions(active, selectLatest)
}

export const initChat = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  set({ initError: false })
  return loadWorkspace(null, true)
    .then(() => {
      set({ ready: true })
    })
    .catch((error: unknown) => {
      set({ initError: true })
      showToast({
        key: 'tavernBootstrapFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        type: 'error',
      })
    })
}

export const selectCharacter = (name: string): void => {
  if (name === get().activeCharacter) {
    return
  }
  set({ activeCharacter: name, activeId: null, sessionCache: {}, sessions: [] })
  void loadSessions(name, true).catch((error: unknown) => {
    showToast({
      key: 'tavernChatListFailed',
      params: { message: error instanceof Error ? error.message : String(error) },
      type: 'error',
    })
  })
}

export const importCharacterCard = async (file: File): Promise<void> => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const character = await tavernRpc.importCharacter(bytes)
    showToast({ key: 'tavernCharacterImported', params: { name: character.name } })
    await loadWorkspace(character.name, false)
    set({ activeId: null })
  } catch (error) {
    showToast({
      key: 'tavernImportFailed',
      params: { message: error instanceof Error ? error.message : String(error) },
      type: 'error',
    })
  }
}

const ensureSessionLoaded = (id: string): Promise<void> => {
  if (getSession(id)) {
    return Promise.resolve()
  }
  const target = parseSessionId(id)
  if (!target) {
    return Promise.resolve()
  }
  set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: false } }))
  return tavernRpc
    .readChat(target.character, target.chatId)
    .then((chat) => {
      if (get().activeCharacter !== target.character) {
        return
      }
      const session = projectChat(chat)
      set((state) => ({
        sessionCache: { ...state.sessionCache, [session.id]: session },
        sessionLoadErrors: Object.fromEntries(
          Object.entries(state.sessionLoadErrors).filter(([key]) => key !== id)
        ),
      }))
      trimSessionCache()
    })
    .catch((error: unknown) => {
      set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: true } }))
      showToast({
        key: 'tavernChatLoadFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        type: 'error',
      })
    })
}

export const selectSession = (id: string): void => {
  if (get().sessions.some((session) => session.id === id)) {
    set({ activeId: id })
    void ensureSessionLoaded(id)
    trimSessionCache()
  }
}

export const newChat = (): void => {
  set({ activeId: null })
  trimSessionCache()
}

const appendOptimistic = (sessionId: string, text: string, runId: string): string | null => {
  const session = getSession(sessionId)
  if (!session) {
    return null
  }
  const now = Date.now()
  const replyId = `local-reply-${runId}`
  const user: UserMessage = {
    id: `local-user-${runId}`,
    role: 'user',
    content: text,
    files: [],
    createdAt: now,
  }
  const reply: AssistantMessage = {
    id: replyId,
    role: 'assistant',
    createdAt: now,
    model: null,
    prefix: true,
    status: 'pending',
    blocks: [],
  }
  const path = getVisibleMessages(session)
  updateSession(sessionId, (current) => ({
    ...appendBranch(current, path.at(-1)?.id ?? null, [user, reply]),
    updatedAt: now,
  }))
  return replyId
}

const registerRun = (
  sessionId: string,
  messageId: string,
  controller: AbortController
): Run | null => {
  const target = parseSessionId(sessionId)
  if (!target) {
    return null
  }
  const run: Run = {
    runId: crypto.randomUUID(),
    sessionId,
    character: target.character,
    chatId: target.chatId,
    messageId,
    text: '',
    frame: 0,
    controller,
  }
  runs.set(run.runId, run)
  set((state) => ({ streaming: { ...state.streaming, [sessionId]: controller } }))
  return run
}

const sendInto = async (
  sessionId: string,
  text: string,
  provider: AgentProvider
): Promise<void> => {
  const controller = new AbortController()
  const runId = crypto.randomUUID()
  const messageId = appendOptimistic(sessionId, text, runId)
  if (messageId === null) {
    return
  }
  const target = parseSessionId(sessionId)
  if (!target) {
    return
  }
  const run: Run = {
    runId,
    sessionId,
    character: target.character,
    chatId: target.chatId,
    messageId,
    text: '',
    frame: 0,
    controller,
  }
  runs.set(runId, run)
  set((state) => ({ streaming: { ...state.streaming, [sessionId]: controller } }))
  try {
    await tavernRpc.sendChat({
      runId,
      character: target.character,
      chatId: target.chatId,
      text,
      provider,
      maxContextTokens: CHAT_CONTEXT_TOKENS,
      maxResponseTokens: CHAT_RESPONSE_TOKENS,
    })
  } catch (error) {
    cleanupRun(runId)
    void refreshFromDisk(run)
    showToast({
      key: 'tavernGenerationFailed',
      params: { message: error instanceof Error ? error.message : String(error) },
      type: 'error',
    })
  }
}

const startChatAndSend = async (
  character: string,
  text: string,
  provider: AgentProvider
): Promise<void> => {
  try {
    const chatId = createChatId(character)
    const chat = await tavernRpc.createChat({
      character,
      chatId,
      greetingIndex: 0,
      preset: '',
      world: '',
    })
    const session = projectChat(chat)
    set((state) => ({
      sessionCache: { ...state.sessionCache, [session.id]: session },
      sessions: sortSessions([toSessionSummary(session), ...state.sessions]),
      activeId: session.id,
    }))
    await sendInto(session.id, text, provider)
  } catch (error) {
    showToast({
      key: 'tavernChatCreateFailed',
      params: { message: error instanceof Error ? error.message : String(error) },
      type: 'error',
    })
  }
}

/**
 * Submits the draft for one chat. A null target creates a new Tavern chat for the active
 * character first; the returned boolean only reports that submission started.
 */
export const sendMessage = (targetSessionId: string | null): boolean => {
  if (!get().ready) {
    return false
  }
  const text = getDraft(targetSessionId).text.trim()
  if (text === '') {
    return false
  }
  const provider = getAgentProvider()
  if (provider === null) {
    showToast({ key: 'providerNotConfigured', type: 'error' })
    return false
  }
  if (targetSessionId === null) {
    const character = get().activeCharacter
    if (character === null) {
      showToast({ key: 'tavernNoCharacter', type: 'error' })
      return false
    }
    clearSentDraft(targetSessionId)
    void startChatAndSend(character, text, provider)
    return true
  }
  if (Object.hasOwn(get().streaming, targetSessionId) || !getSession(targetSessionId)) {
    return false
  }
  clearSentDraft(targetSessionId)
  void sendInto(targetSessionId, text, provider)
  return true
}

const lastVisibleReply = (session: Session): AssistantMessage | null => {
  const last = getVisibleMessages(session).at(-1)
  return last?.role === 'assistant' ? last : null
}

export const regenerateReply = (sessionId: string, messageId?: string): void => {
  if (Object.hasOwn(get().streaming, sessionId)) {
    return
  }
  const session = getSession(sessionId)
  const reply = session ? lastVisibleReply(session) : null
  if (!session || !reply || (messageId !== undefined && messageId !== reply.id)) {
    return
  }
  const provider = getAgentProvider()
  const target = parseSessionId(sessionId)
  if (provider === null || !target) {
    showToast({ key: 'providerNotConfigured', type: 'error' })
    return
  }
  streamTextInto(sessionId, reply.id, '')
  const controller = new AbortController()
  const run = registerRun(sessionId, reply.id, controller)
  if (!run) {
    return
  }
  void tavernRpc
    .regenerateChat({
      runId: run.runId,
      character: target.character,
      chatId: target.chatId,
      provider,
      maxContextTokens: CHAT_CONTEXT_TOKENS,
      maxResponseTokens: CHAT_RESPONSE_TOKENS,
    })
    .catch((error: unknown) => {
      cleanupRun(run.runId)
      void refreshFromDisk(run)
      showToast({
        key: 'tavernGenerationFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        type: 'error',
      })
    })
}

export const continueReply = (sessionId: string, messageId: string): void => {
  if (Object.hasOwn(get().streaming, sessionId)) {
    return
  }
  const session = getSession(sessionId)
  const reply = session ? lastVisibleReply(session) : null
  if (!session || !reply || reply.id !== messageId) {
    return
  }
  const provider = getAgentProvider()
  const target = parseSessionId(sessionId)
  if (provider === null || !target) {
    showToast({ key: 'providerNotConfigured', type: 'error' })
    return
  }
  updateSession(sessionId, (current) => ({
    ...current,
    messages: current.messages.map((message) =>
      message.id === reply.id && message.role === 'assistant'
        ? { ...message, status: 'streaming' }
        : message
    ),
  }))
  const controller = new AbortController()
  const run = registerRun(sessionId, reply.id, controller)
  if (!run) {
    return
  }
  run.text = reply.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
  void tavernRpc
    .continueChat({
      runId: run.runId,
      character: target.character,
      chatId: target.chatId,
      provider,
      maxContextTokens: CHAT_CONTEXT_TOKENS,
      maxResponseTokens: CHAT_RESPONSE_TOKENS,
    })
    .catch((error: unknown) => {
      cleanupRun(run.runId)
      void refreshFromDisk(run)
      showToast({
        key: 'tavernGenerationFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        type: 'error',
      })
    })
}

/** Switches the selected swipe; swipes are projected as sibling message versions. */
export const selectMessageVersion = (sessionId: string, messageId: string): void => {
  if (Object.hasOwn(get().streaming, sessionId)) {
    return
  }
  const match = /^m(\d+)s(\d+)$/.exec(messageId)
  const target = parseSessionId(sessionId)
  if (!match || !target) {
    return
  }
  const messageIndex = Number(match[1])
  const swipeIndex = Number(match[2])
  void tavernRpc
    .swipeChat({
      character: target.character,
      chatId: target.chatId,
      messageIndex,
      swipeIndex,
    })
    .then(applyChat)
    .catch((error: unknown) => {
      showToast({
        key: 'tavernSwipeFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        type: 'error',
      })
    })
}

export const stopReply = (sessionId: string): void => {
  const run = [...runs.values()].find((item) => item.sessionId === sessionId)
  if (!run) {
    return
  }
  run.controller.abort()
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.id === run.messageId && message.role === 'assistant'
        ? { ...message, status: 'stopped' }
        : message
    ),
  }))
  let attempts = 0
  const abort = (): void => {
    // The run may not be registered in the worker yet; retry until it is or it ends.
    if (!runs.has(run.runId)) {
      return
    }
    attempts += 1
    if (attempts > ABORT_RETRY_LIMIT) {
      // Keep the run registered so a late finished/aborted event still reconciles the chat.
      void refreshFromDisk(run)
      return
    }
    void tavernRpc.abortChat(run.runId).catch(() => {})
    setTimeout(abort, ABORT_RETRY_DELAY)
  }
  abort()
}

export const retrySessionLoad = (id: string): void => {
  void ensureSessionLoaded(id)
}