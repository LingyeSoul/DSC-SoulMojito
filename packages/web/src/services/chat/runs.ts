import type {
  AgentProvider,
  ChatPreviewResult,
  ChatTraceEntry,
  ChatToolStepView,
  ChatView,
  PresetDetailView,
  TavernChatTool,
  TurnCandidatesView,
} from '@dsc/contracts'
import { showToast } from '../../components/base/toastState.js'
import { requestManagementPanel } from '../../components/panel/managementPanelEvent.js'
import { getAgentProvider } from '../provider.js'
import { tavernRpc } from '../tavern/rpc.js'
import { omit } from '../../utils/records.js'
import { reportError } from './report.js'
import { useChatStore, type ChatRun, type RunMode } from './state.js'
import { applyChat, reloadChat } from './workspace.js'

/** Delay between abort retries while the runtime is still accepting the request. */
const ABORT_RETRY_DELAY = 50
const ABORT_RETRY_LIMIT = 40

/** A run while it is in flight: what the transcript shows of it, and the buffers that deltas append to. */
interface LiveRun {
  readonly runId: string
  readonly sessionId: string
  readonly character: string
  readonly chatId: string
  readonly start: RunStart
  readonly startedAt: number
  text: string
  trace: readonly ChatTraceEntry[]
  frame: number
  firstTokenAt: number | null
  lastTokenAt: number | null
  outputChars: number
}

interface TokenBudgets {
  readonly maxContextTokens: number
  readonly maxResponseTokens: number
}

interface GenerationRequest extends TokenBudgets {
  readonly runId: string
  readonly provider: AgentProvider
  readonly stream: boolean
}

interface RunStart {
  readonly mode: RunMode
  /** Text the stream continues from: empty, or the message a continue extends. */
  readonly text: string
  readonly outgoingText: string | null
  readonly targetIndex: number | null
}

type ChatTarget = Pick<ChatView, 'character' | 'chatId'>

const liveRuns = new Map<string, LiveRun>()
const presetDetails = new Map<string, PresetDetailView>()
const { getState: get, setState: set } = useChatStore

/** What the store shows for a live run; it is not being stopped unless the store entry says so. */
const runView = (run: LiveRun): ChatRun => ({
  runId: run.runId,
  mode: run.start.mode,
  stopping: false,
  text: run.text,
  trace: run.trace,
  outgoingText: run.start.outgoingText,
  targetIndex: run.start.targetIndex,
  startedAt: run.startedAt,
  firstTokenAt: run.firstTokenAt,
  lastTokenAt: run.lastTokenAt,
  outputChars: run.outputChars,
})

/** The runs in flight for one character. */
const liveRunsOf = (character: string): readonly LiveRun[] =>
  [...liveRuns.values()].filter((run) => run.character === character)

/** The run in flight on one chat, if any. */
const liveRunOf = (sessionId: string): LiveRun | undefined =>
  [...liveRuns.values()].find((run) => run.sessionId === sessionId)

/** Deltas append to the live buffers and reach the store once per animation frame. */
const writeRunText = (run: LiveRun): void => {
  run.frame = 0
  set((state) => {
    const current = state.runs[run.sessionId]
    if (current === undefined || current.runId !== run.runId) {
      return state
    }
    return {
      runs: {
        ...state.runs,
        [run.sessionId]: {
          ...current,
          text: run.text,
          trace: run.trace,
          firstTokenAt: run.firstTokenAt,
          lastTokenAt: run.lastTokenAt,
          outputChars: run.outputChars,
        },
      },
    }
  })
}

const scheduleFlush = (run: LiveRun): void => {
  if (run.frame !== 0) {
    return
  }
  run.frame = requestAnimationFrame(() => writeRunText(run))
}

/** A reasoning delta extends the current thinking block, or opens a new one after a tool call. */
const withReasoningDelta = (
  trace: readonly ChatTraceEntry[],
  delta: string
): readonly ChatTraceEntry[] => {
  if (delta === '') {
    return trace
  }
  const last = trace.at(-1)
  if (last?.kind === 'reasoning') {
    return [...trace.slice(0, -1), { kind: 'reasoning', text: last.text + delta }]
  }
  return [...trace, { kind: 'reasoning', text: delta }]
}

/** A tool event appends its call in sequence, or replaces that call in place on the end event. */
const withToolEvent = (
  trace: readonly ChatTraceEntry[],
  event: TavernChatTool
): readonly ChatTraceEntry[] => {
  const step: ChatToolStepView = {
    callId: event.callId,
    toolName: event.toolName,
    args: event.args,
    result: event.result,
    isError: event.isError,
    durationMs: event.durationMs,
  }
  const index = trace.findIndex((entry) => entry.kind === 'tool' && entry.step.callId === event.callId)
  if (index === -1) {
    return [...trace, { kind: 'tool', step }]
  }
  return trace.map((entry, at) => (at === index ? { kind: 'tool', step } : entry))
}

/** Tool progress is not streamed text, so it reaches the store at once instead of on the text frame. */
const writeRunTrace = (run: LiveRun): void => {
  set((state) => {
    const current = state.runs[run.sessionId]
    if (current === undefined || current.runId !== run.runId) {
      return state
    }
    return { runs: { ...state.runs, [run.sessionId]: { ...current, trace: run.trace } } }
  })
}

const endRun = (runId: string): LiveRun | null => {
  const run = liveRuns.get(runId)
  if (run === undefined) {
    return null
  }
  if (run.frame !== 0) {
    cancelAnimationFrame(run.frame)
  }
  liveRuns.delete(runId)
  set((state) => {
    const current = state.runs[run.sessionId]
    if (current === undefined || current.runId !== runId) {
      return state
    }
    return { runs: omit(state.runs, (key) => key === run.sessionId) }
  })
  return run
}

tavernRpc.subscribeChatEvents((event) => {
  const run = liveRuns.get(event.runId)
  if (run === undefined) {
    return
  }
  switch (event.type) {
    case 'tavern.chat.user': {
      if (get().activeCharacter === run.character) {
        applyChat(event.chat)
      }
      return
    }
    case 'tavern.chat.delta': {
      if (event.delta !== '') {
        // The speed window spans every generated token: reasoning counts, not just reply text.
        const at = Date.now()
        run.firstTokenAt ??= at
        run.lastTokenAt = at
        run.outputChars += event.delta.length
      }
      if (event.channel === 'reasoning') {
        run.trace = withReasoningDelta(run.trace, event.delta)
      } else {
        run.text += event.delta
      }
      scheduleFlush(run)
      return
    }
    case 'tavern.chat.tool': {
      run.trace = withToolEvent(run.trace, event)
      writeRunTrace(run)
      return
    }
    case 'tavern.chat.finished': {
      const ended = endRun(event.runId)
      // A run the user walked away from (see `detachRunsOf`) still finishes in the worker and is
      // stored there; its chat is not put back into view.
      if (get().activeCharacter === run.character) {
        applyChat(event.chat)
      }
      // The runtime reports what it had to drop or skip. Toasts replace each other, so the notes go out as one.
      if (event.warnings.length > 0) {
        showToast(event.warnings.join('\n'))
      }
      // Write-as-me stores one user message; the character answers it next, the way it answers a
      // sent message. Only the chat still open on screen continues: a draft the user walked away
      // from stays unanswered instead of starting a reply in whatever chat is open now.
      if (
        ended !== null &&
        ended.start.mode === 'impersonate' &&
        get().activeCharacter === ended.character &&
        get().activeId === ended.sessionId
      ) {
        void triggerReply()
      }
      return
    }
    case 'tavern.chat.aborted': {
      endRun(event.runId)
      // Nothing is stored for an interrupted reply; re-read to show the chat as it is on disk.
      void reloadChat(run.character, run.chatId)
      return
    }
    case 'tavern.chat.failed': {
      endRun(event.runId)
      void reloadChat(run.character, run.chatId)
      showToast({ key: 'generationFailed', params: { message: event.message }, type: 'error' })
      return
    }
  }
})

/** Drops the cached preset bodies so the next request uses the edited values. */
export const invalidatePresetDetails = (): void => {
  presetDetails.clear()
}

/**
 * Takes the runs of one character out of the visible state when the user leaves that
 * character. The worker keeps generating: each run stays registered until its terminal
 * event arrives and retires it, so the reply is still stored, but its deltas no longer
 * reach the store and the composer of another character never shows a stale "stop" button.
 */
export const detachRunsOf = (character: string): void => {
  const detached = liveRunsOf(character)
  if (detached.length === 0) {
    return
  }
  const sessionIds = new Set(detached.map((run) => run.sessionId))
  for (const run of detached) {
    if (run.frame !== 0) {
      cancelAnimationFrame(run.frame)
      run.frame = 0
    }
  }
  set((state) => ({ runs: omit(state.runs, (key) => sessionIds.has(key)) }))
}

/**
 * Puts the runs of a character back into view when the user returns to it while they
 * still stream. Without them the chat would look idle, and a second run could be started
 * on a chat that already has one.
 */
const attachRunsOf = (character: string): void => {
  const returned = liveRunsOf(character)
  if (returned.length === 0) {
    return
  }
  set((state) => ({
    runs: {
      ...state.runs,
      ...Object.fromEntries(
        returned
          .filter((run) => state.runs[run.sessionId] === undefined)
          .map((run) => [run.sessionId, runView(run)] as const)
      ),
    },
  }))
}

// Leaving a character detaches its runs and coming back re-attaches the ones still streaming.
// Watching the store keeps the rule in one place: no caller of `selectCharacter` or
// `refreshWorkspace` has to remember it.
let watchedCharacter: string | null = get().activeCharacter
useChatStore.subscribe((state) => {
  if (state.activeCharacter === watchedCharacter) {
    return
  }
  const left = watchedCharacter
  const entered = state.activeCharacter
  watchedCharacter = entered
  if (left !== null) {
    detachRunsOf(left)
  }
  if (entered !== null) {
    attachRunsOf(entered)
  }
})

const readPresetDetail = async (name: string): Promise<PresetDetailView> => {
  const cached = presetDetails.get(name)
  if (cached !== undefined) {
    return cached
  }
  const detail = await tavernRpc.call('preset.read', { name })
  presetDetails.set(name, detail)
  return detail
}

/** The token limits of a request: the values of the chat's preset, else the workspace defaults. */
const resolveBudgets = async (presetName: string, defaults: TokenBudgets): Promise<TokenBudgets> => {
  if (presetName === '') {
    return defaults
  }
  const detail = await readPresetDetail(presetName)
  return {
    maxContextTokens: detail.sampler.maxContextTokens ?? defaults.maxContextTokens,
    maxResponseTokens: detail.sampler.maxResponseTokens ?? defaults.maxResponseTokens,
  }
}

const activeChat = (): ChatView | null => {
  const state = get()
  return state.activeId === null ? null : (state.chats[state.activeId] ?? null)
}

/** Registers a run on the open chat and sends the request; false when nothing could start. */
const beginRun = async (
  start: RunStart,
  send: (request: GenerationRequest, target: ChatTarget) => Promise<unknown>
): Promise<boolean> => {
  const state = get()
  const sessionId = state.activeId
  const chat = sessionId === null ? undefined : state.chats[sessionId]
  const settings = state.settings
  if (sessionId === null || chat === undefined || settings === null) {
    return false
  }
  // The run is claimed here, before the first `await`: reading the preset yields, and a second click
  // during that gap would otherwise pass the same check and start a second run on the chat. It is
  // live from now on as well, so a stop asked while the preset is still being read reaches it.
  const run = claimRun(sessionId, chat, start)
  if (run === null) {
    return false
  }
  const release = (): void => {
    liveRuns.delete(run.runId)
    set((current) => {
      if (current.runs[sessionId]?.runId !== run.runId) {
        return current
      }
      return { runs: omit(current.runs, (key) => key === sessionId) }
    })
  }
  const provider = getAgentProvider()
  if (provider === null) {
    release()
    showToast({ key: 'providerMissing', type: 'error' })
    requestManagementPanel('settingsModels')
    return false
  }
  let budgets: TokenBudgets
  try {
    budgets = await resolveBudgets(chat.preset === '' ? settings.activePreset : chat.preset, {
      maxContextTokens: settings.defaultContextTokens,
      maxResponseTokens: settings.defaultResponseTokens,
    })
  } catch (error) {
    release()
    reportError('actionLoadWorkspace', error)
    return false
  }
  try {
    await send(
      { runId: run.runId, provider, ...budgets, stream: settings.streamReplies },
      { character: run.character, chatId: run.chatId }
    )
  } catch (error) {
    release()
    reportError('actionGenerate', error)
    return false
  }
  return true
}

/**
 * Claims the open chat for a new run, synchronously, and makes the run live. Returns
 * null when a run is already in flight there; the claim is what every later check
 * reads as "a run is in progress".
 */
const claimRun = (sessionId: string, chat: ChatView, start: RunStart): LiveRun | null => {
  if (get().runs[sessionId] !== undefined || liveRunOf(sessionId) !== undefined) {
    return null
  }
  const run: LiveRun = {
    runId: crypto.randomUUID(),
    sessionId,
    character: chat.character,
    chatId: chat.chatId,
    start,
    startedAt: Date.now(),
    text: start.text,
    trace: [],
    frame: 0,
    firstTokenAt: null,
    lastTokenAt: null,
    outputChars: 0,
  }
  liveRuns.set(run.runId, run)
  set((state) => ({ runs: { ...state.runs, [sessionId]: runView(run) } }))
  return run
}

const lastAssistantIndex = (chat: ChatView): number | null => {
  const last = chat.messages.at(-1)
  return last === undefined || last.isUser ? null : chat.messages.length - 1
}

/** Sends the user's message on the open chat and streams the reply. */
export const sendMessage = async (text: string, member?: string): Promise<boolean> =>
  beginRun(
    { mode: 'send', text: '', outgoingText: text, targetIndex: null },
    (request, target) =>
      tavernRpc.call('chat.send', {
        ...request,
        ...target,
        text,
        ...(member === undefined ? {} : { triggerMember: member }),
      })
  )

const regenerate = async (feedback: string | null): Promise<boolean> => {
  const chat = activeChat()
  if (chat === null || chat.messages.length === 0) {
    return false
  }
  // With an assistant reply last this rewrites that reply; with a user floor
  // last the runtime answers it and appends a new assistant floor.
  const targetIndex = lastAssistantIndex(chat)
  return beginRun(
    {
      mode: 'regenerate',
      text: targetIndex === null ? '' : (chat.messages[targetIndex]?.text ?? ''),
      outgoingText: null,
      targetIndex,
    },
    (request, target) => tavernRpc.call('chat.regenerate', { ...request, ...target, feedback })
  )
}

/** Writes a new version of the last reply. */
export const regenerateReply = async (): Promise<boolean> => regenerate(null)

/** Rewrites the last reply with one user-provided instruction. */
export const rewriteReply = async (feedback: string): Promise<boolean> => regenerate(feedback)

/** Answers the chat as it stands with a new reply; STscript `/trigger` asks for this. */
export const triggerReply = async (member?: string): Promise<boolean> => {
  if (activeChat() === null) {
    return false
  }
  return beginRun(
    { mode: 'trigger', text: '', outgoingText: null, targetIndex: null },
    (request, target) =>
      tavernRpc.call('chat.trigger', {
        ...request,
        ...target,
        ...(member === undefined ? {} : { triggerMember: member }),
      })
  )
}

/** Extends the last reply. */
export const continueReply = async (): Promise<boolean> => {
  const chat = activeChat()
  const targetIndex = chat === null ? null : lastAssistantIndex(chat)
  if (chat === null || targetIndex === null) {
    return false
  }
  return beginRun(
    { mode: 'continue', text: chat.messages[targetIndex]?.text ?? '', outgoingText: null, targetIndex },
    (request, target) => tavernRpc.call('chat.continue', { ...request, ...target })
  )
}

/** Drafts the user's next message; the result is stored as a user message. */
export const impersonate = async (): Promise<boolean> =>
  beginRun(
    { mode: 'impersonate', text: '', outgoingText: null, targetIndex: null },
    (request, target) => tavernRpc.call('chat.impersonate', { ...request, ...target })
  )

/** The provider and token budgets a side generation needs, or a clear reason why it cannot run. */
const sideGenerationTarget = async (): Promise<{
  readonly chat: ChatView
  readonly provider: AgentProvider
  readonly budgets: TokenBudgets
}> => {
  const chat = activeChat()
  const settings = get().settings
  const provider = getAgentProvider()
  if (chat === null || settings === null) {
    throw new Error('Open a chat before generating candidates or a preview')
  }
  if (provider === null) {
    throw new Error('Connect a model service before generating candidates or a preview')
  }
  const budgets = await resolveBudgets(chat.preset === '' ? settings.activePreset : chat.preset, {
    maxContextTokens: settings.defaultContextTokens,
    maxResponseTokens: settings.defaultResponseTokens,
  })
  return { chat, provider, budgets }
}

/** Proposes next messages without starting a run or touching the chat. */
export const requestCandidates = async (feedback: string | null): Promise<TurnCandidatesView> => {
  const { chat, provider, budgets } = await sideGenerationTarget()
  return tavernRpc.call('chat.candidates', {
    character: chat.character,
    chatId: chat.chatId,
    provider,
    maxContextTokens: budgets.maxContextTokens,
    maxResponseTokens: budgets.maxResponseTokens,
    feedback,
  })
}

/** Generates one reply for a typed line without storing anything. */
export const requestPreview = async (text: string): Promise<ChatPreviewResult> => {
  const { chat, provider, budgets } = await sideGenerationTarget()
  return tavernRpc.call('chat.preview', {
    character: chat.character,
    chatId: chat.chatId,
    provider,
    maxContextTokens: budgets.maxContextTokens,
    maxResponseTokens: budgets.maxResponseTokens,
    text,
  })
}

/** Asks the runtime to stop the run on the open chat. */
export const stopReply = (): void => {
  const sessionId = get().activeId
  if (sessionId === null) {
    return
  }
  const run = get().runs[sessionId]
  if (run === undefined) {
    return
  }
  set((state) => ({
    runs: { ...state.runs, [sessionId]: { ...run, stopping: true } },
  }))
  let attempts = 0
  const abort = (): void => {
    // The runtime registers the run once it accepts the request, which can lag
    // the first call; keep asking until the run has ended.
    if (!liveRuns.has(run.runId)) {
      return
    }
    attempts += 1
    if (attempts > ABORT_RETRY_LIMIT) {
      // The runtime did not take the abort. Put the button back so the user can try again,
      // and say so: a run that looks stopped but is still streaming must not pass for stopped.
      set((state) => {
        const current = state.runs[sessionId]
        if (current === undefined || current.runId !== run.runId) {
          return state
        }
        return { runs: { ...state.runs, [sessionId]: { ...current, stopping: false } } }
      })
      showToast({ key: 'stopFailed', type: 'error' })
      return
    }
    // A failed call is retried by the next tick; the run ending is the only exit.
    void tavernRpc.call('chat.abort', { runId: run.runId }).catch(() => undefined)
    setTimeout(abort, ABORT_RETRY_DELAY)
  }
  abort()
}
