/**
 * STscript in the composer: the vendored interpreter runs the script against
 * this chat. Chat actions write through the chat actions modules; a generation
 * the script asks for is not run here but returned as a request for the shell,
 * which owns the streaming run.
 */

import type { QuickReplySetView, ScriptGenerationMode, ScriptGenerationRequest, ScriptResultView } from '@dsc/contracts'
import type { CharacterCardIR, ChatLogIR, RegexScriptIR } from '@dsh-soulmojito/format'
import { chatStem } from '@dsh-soulmojito/format'
import { createMacroEngine } from '@dsh-soulmojito/macros'
import type { MacroEngine, VariableMap, VariableValue } from '@dsh-soulmojito/macros'
import type {
  ScriptCommand,
  ScriptEnv,
  StscriptCommandResult,
  StscriptCommandSpec,
} from '@dsh-soulmojito/script'
import { registerStscriptCommand, runScript, ScriptError, stscriptCommandNames } from '@dsh-soulmojito/script'
import { readActivePersona } from './active-persona.js'
import { branchLatestChat, checkpointChat, renameChatTitle } from './chat-files.js'
import {
  cutMessages,
  setMessageRangeHidden,
  moveMessageTo,
  swipeLastMessage,
} from './chat-actions.js'
import { sameVariables, withChatVariables, withVariableChanges } from './chat-variables.js'
import { chatMacroInit } from './macros.js'
import { mutateChatMetadata } from './metadata.js'
import { addScriptInjection } from './script-injections.js'
import type { ScriptInjection, ScriptInjectionPosition } from './script-injections.js'
import { createWarningSink, regexDeps, runSlashRegex } from './regex-apply.js'
import { collectRegexScripts } from './regex.js'
import { abortAllScriptGenerations } from './script-generations.js'
import { appendMessage, findCharacterFile, readCharacter, readChat } from './store.js'
import type { TavernContext } from './store.js'
import { readTavernState, updateTavernState } from './state.js'
import type { StateVariable, TavernState } from './state.js'
import { readQuickReplySets } from './quick-replies.js'
import { resolveChatPresetName } from './chat-preset.js'
import { lastSpeakerOf } from './group-turn.js'
import { storedChatView } from './handlers/project.js'
import type { HostLogger } from './host-context.js'
import { chatGroupSnapshotOf, chatVariablesOf } from './views.js'

export interface ScriptHost {
  readonly ctx: TavernContext
  readonly character: string
  readonly chatId: string
  readonly logger: HostLogger
}

/** What one script run still may change after it started. */
export interface ScriptSession {
  /** The generation the script asked for; null until it asks. */
  generation: ScriptGenerationRequest | null
  /** The command that asked for `generation`. */
  generationCommand: string
  /** Ids of the quick reply sets being run, to refuse a set that runs itself. */
  readonly runningQuickReplies: Set<string>
}

export interface ScriptEnvDeps {
  readonly host: ScriptHost
  readonly state: TavernState
  readonly card: CharacterCardIR
  /** Every regex script that applies to the chat. */
  readonly regexScripts: readonly RegexScriptIR[]
  readonly macros: MacroEngine
  readonly session: ScriptSession
  /** False where the host cannot start a generation: `/trigger`, `/regenerate` and `/continue` then report that they are not available. */
  readonly canGenerate: boolean
}

/* ------------------------- host command variants ------------------------- */

const changed = (output: string): StscriptCommandResult => ({ output, chatChanged: true })

const unchanged = (output: string): StscriptCommandResult => ({ output, chatChanged: false })

/** The interpreter's own error for a command whose action the host did not provide. */
const requireAction = <A>(action: A | undefined, command: string): A => {
  if (action === undefined) {
    throw new ScriptError(`/${command} is not available in this context`)
  }
  return action
}

type ScriptMessageRole = 'system' | 'user' | 'assistant'

/**
 * Actions the host's own command variants need beyond the interpreter's
 * `ScriptEnv`: the chat append with an explicit role, and the one-shot
 * `/inject` queue. The interpreter never reads them; the specs below cast the
 * environment they are given back to this shape.
 */
interface ScriptHostActions {
  readonly append: (role: ScriptMessageRole, text: string) => Promise<void>
  readonly inject: (injection: ScriptInjection) => Promise<void>
  /** `/gen`: the same trigger request as `/trigger`, labelled with the command that asked. */
  readonly requestTrigger?: (command: string, member: string | undefined,) => void
}

interface HostScriptEnv extends ScriptEnv {
  readonly hostActions?: ScriptHostActions
}

const isMessageRole = (value: string): value is ScriptMessageRole =>
  value === 'system' || value === 'user' || value === 'assistant'

/** `/message` and `/inject` roles; an omitted role is the caller's fallback. */
const messageRole = (
  value: string | undefined,
  fallback: ScriptMessageRole,
  command: string
): ScriptMessageRole => {
  if (value === undefined) {
    return fallback
  }
  if (!isMessageRole(value)) {
    throw new ScriptError(`/${command}: role must be system, user or assistant, got "${value}"`)
  }
  return value
}

/**
 * ST's emote form: the body wrapped in one pair of asterisks (`*waves*`), which
 * the transcript renders as italic action text. A body already wrapped is kept
 * as written instead of gaining a second pair.
 */
const emoteText = (text: string): string =>
  text.length >= 2 && text.startsWith('*') && text.endsWith('*') ? text : `*${text}*`

/** ST's prompt-manager default depth for an injection that names none. */
const DEFAULT_INJECTION_DEPTH = 4

const injectionPosition = (value: string | undefined,): ScriptInjectionPosition => {
  if (value === undefined || value === 'in_chat') {
    return 'in_chat'
  }
  if (value === 'before_prompt') {
    return 'before_prompt'
  }
  throw new ScriptError(`/inject: position must be in_chat or before_prompt, got "${value}"`)
}

const injectionDepth = (value: string | undefined,): number => {
  if (value === undefined) {
    return DEFAULT_INJECTION_DEPTH
  }
  const depth = Number(value)
  if (!Number.isInteger(depth) || depth < 0) {
    throw new ScriptError(`/inject: depth must be a non-negative integer, got "${value}"`)
  }
  return depth
}

/** A `/setvar` value: a number or boolean literal stays typed, everything else is text. */
const parseVariable = (raw: string): VariableValue => {
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
    return Number(raw)
  }
  if (raw === 'true') {
    return true
  }
  if (raw === 'false') {
    return false
  }
  return raw
}

/** `/setvar key=value` and `/setvar key value` both name a variable. */
const variableTarget = (cmd: ScriptCommand): { name: string; value: string } => {
  const named = Object.entries(cmd.named)[0]
  if (named !== undefined && cmd.args.length === 0) {
    return { name: named[0], value: named[1] }
  }
  return { name: cmd.args[0] ?? '', value: cmd.args.length > 1 ? cmd.args.slice(1).join(' ') : '' }
}

const setvarCommand: StscriptCommandSpec = {
  name: 'setvar',
  run: (cmd, env) => {
    const target = variableTarget(cmd)
    if (target.name === '') {
      throw new ScriptError('Usage: /setvar key=value')
    }
    const value = parseVariable(target.value)
    env.setVar(target.name, value)
    return changed(`${target.name} = ${JSON.stringify(value)}`)
  },
}

const getvarCommand: StscriptCommandSpec = {
  name: 'getvar',
  run: (cmd, env) => unchanged(JSON.stringify(env.getVar(cmd.args[0] ?? '') ?? null)),
}

const helpCommand: StscriptCommandSpec = {
  name: 'help',
  run: () =>
    unchanged(
      `Supported slash commands: ${stscriptCommandNames()
        .map((name) => `/${name}`)
        .join(', ')}`
    ),
}

const sendCommand: StscriptCommandSpec = {
  name: 'send',
  run: async (cmd, env) => {
    const send = requireAction(env.send, 'send')
    if (cmd.raw.trim() === '') {
      throw new ScriptError('/send requires a message')
    }
    await send(cmd.raw)
    return changed('sent')
  },
}

const sysCommand: StscriptCommandSpec = {
  name: 'sys',
  run: async (cmd, env) => {
    const system = requireAction(env.system, 'sys')
    if (cmd.raw.trim() === '') {
      throw new ScriptError('/sys requires a message')
    }
    await system(cmd.raw)
    return changed('system message appended')
  },
}

const messageCommand: StscriptCommandSpec = {
  name: 'message',
  run: async (cmd, env) => {
    const { append } = requireAction((env as HostScriptEnv).hostActions, 'message')
    const role = messageRole(cmd.named['role'], 'assistant', 'message')
    const text = cmd.args.join(' ').trim()
    if (text === '') {
      throw new ScriptError('/message requires text')
    }
    await append(role, text)
    return changed(`message appended as ${role}`)
  },
}

const emoteCommand: StscriptCommandSpec = {
  name: 'emote',
  run: async (cmd, env) => {
    const { append } = requireAction((env as HostScriptEnv).hostActions, 'emote')
    const text = cmd.args.join(' ').trim()
    if (text === '') {
      throw new ScriptError('/emote requires text')
    }
    await append('assistant', emoteText(text))
    return changed('emote appended')
  },
}

const injectCommand: StscriptCommandSpec = {
  name: 'inject',
  run: async (cmd, env) => {
    const { inject } = requireAction((env as HostScriptEnv).hostActions, 'inject')
    const role = messageRole(cmd.named['role'], 'system', 'inject')
    const text = cmd.args.join(' ').trim()
    if (text === '') {
      throw new ScriptError('/inject requires text')
    }
    await inject({
      position: injectionPosition(cmd.named['position']),
      depth: injectionDepth(cmd.named['depth']),
      role,
      text,
    })
    return changed('injected')
  },
}

/** `/gen` requests the same trigger generation as `/trigger`; one script still asks at most once. */
const genCommand: StscriptCommandSpec = {
  name: 'gen',
  run: (cmd, env) => {
    const request = requireAction((env as HostScriptEnv).hostActions?.requestTrigger, 'gen')
    request('gen', cmd.args[0])
    return changed('generation requested')
  },
}

const stopCommand: StscriptCommandSpec = {
  name: 'stop',
  run: (_cmd, env) => {
    const stop = requireAction(env.stop, 'stop')
    // The host's stop action reports how many generations it aborted; the
    // interpreter types the action as returning nothing.
    return unchanged(String((stop as () => number)()))
  },
}

let hostCommandsRegistered = false

/**
 * Registers the commands whose results this host reported before the vendored
 * interpreter existed, so scripts written for it keep their output, plus
 * `/help`, which the interpreter leaves to the host.
 */
const registerHostCommands = (): void => {
  if (hostCommandsRegistered) {
    return
  }
  for (const spec of [
    setvarCommand,
    getvarCommand,
    helpCommand,
    sendCommand,
    sysCommand,
    messageCommand,
    emoteCommand,
    injectCommand,
    genCommand,
    stopCommand,
  ]) {
    registerStscriptCommand(spec)
  }
  hostCommandsRegistered = true
}

/* ------------------------------- script env ------------------------------ */

const appendScriptMessage = async (
  deps: ScriptEnvDeps,
  role: ScriptMessageRole,
  text: string
): Promise<void> => {
  const { host } = deps
  await appendMessage(host.ctx, {
    character: host.character,
    chatId: host.chatId,
    text,
    isUser: role === 'user',
    isSystem: role === 'system',
    userName: deps.state.userName,
    characterName: deps.card.data.name,
  })
}

/** Records the generation a script asks for; one script asks once. A named member is carried as-is and validated when the group turn resolves it. */
const requestGeneration = (
  session: ScriptSession,
  mode: ScriptGenerationMode,
  command: string,
  member: string | undefined
): void => {
  if (session.generation !== null) {
    throw new ScriptError(
      `/${command}: this script already asked for a /${session.generationCommand} generation`
    )
  }
  session.generation = { mode, member: member ?? null }
  session.generationCommand = command
}

const findQuickReplySet = async (
  host: ScriptHost,
  name: string
): Promise<QuickReplySetView | undefined> => {
  const target = name.trim().toLowerCase()
  const sets = await readQuickReplySets(host.ctx)
  return sets.find((set) => set.name.trim().toLowerCase() === target)
}

/** The interpreter environment of one script run over one chat. */
export const createScriptEnv = (deps: ScriptEnvDeps): ScriptEnv => {
  const { host, macros, session, regexScripts } = deps
  const expand = (text: string): string => macros.expand(text)
  const generation =
    deps.canGenerate
      ? {
          trigger: async (member: string | undefined): Promise<void> => {
            // A trigger answers the chat as it stands with a new reply; it never rewrites the last one.
            requestGeneration(session, 'trigger', 'trigger', member)
          },
          regenerate: async (): Promise<void> => {
            requestGeneration(session, 'regenerate', 'regenerate', undefined)
          },
          continue: async (): Promise<void> => {
            requestGeneration(session, 'continue', 'continue', undefined)
          },
        }
      : {}
  const hostActions: ScriptHostActions = {
    append: async (role, text) => {
      const trimmed = text.trim()
      if (trimmed !== '') {
        await appendScriptMessage(deps, role, trimmed)
      }
    },
    inject: async (injection) => {
      await addScriptInjection(host.ctx, host.character, host.chatId, injection)
    },
    ...(deps.canGenerate
      ? {
          requestTrigger: (command: string, member: string | undefined,): void => {
            requestGeneration(session, 'trigger', command, member)
          },
        }
      : {}),
  }
  const env: HostScriptEnv = {
    expand,
    getVar: (name) => macros.getVar(name),
    setVar: (name, value) => {
      macros.setVar(name, value)
    },
    deleteVar: (name) => macros.deleteVar(name),
    getGlobalVar: (name) => macros.getGlobalVar(name),
    setGlobalVar: (name, value) => {
      macros.setGlobalVar(name, value)
    },
    deleteGlobalVar: (name) => macros.deleteGlobalVar(name),
    hostActions,
    send: (text) => hostActions.append('user', text),
    system: (text) => hostActions.append('system', text),
    ...generation,
    stop: () => abortAllScriptGenerations(),
    cut: async (from, to) => {
      await cutMessages(host.ctx, host.character, host.chatId, from, to)
    },
    swipe: async (delta) => {
      await swipeLastMessage(host.ctx, host.character, host.chatId, delta)
    },
    hide: async (from, to) => {
      await setMessageRangeHidden(host.ctx, host.character, host.chatId, from, to, true)
    },
    unhide: async (from, to) => {
      await setMessageRangeHidden(host.ctx, host.character, host.chatId, from, to, false)
    },
    move: async (from, to) => {
      await moveMessageTo(host.ctx, host.character, host.chatId, from, to)
    },
    rename: async (name) => {
      if (name.trim() === '') {
        throw new ScriptError('/rename: the name is empty')
      }
      await renameChatTitle(host.ctx, host.character, host.chatId, name)
    },
    branch: async (messageId, name) => {
      const source = await readChat(host.ctx, host.character, host.chatId)
      const messageIndex = messageId ?? source.messages.length - 1
      if (messageIndex < 0) {
        throw new ScriptError('/branch: the chat has no messages to branch from')
      }
      await branchLatestChat(
        host.ctx,
        host.character,
        host.chatId,
        messageIndex,
        name === undefined ? chatStem(host.chatId) : name
      )
    },
    checkpoint: async (messageId) => {
      await checkpointChat(host.ctx, host.character, host.chatId, messageId ?? null)
    },
    listVars: () =>
      Object.entries(macros.snapshotVars().local)
        .map(([name, value]) => `${name}=${String(value)}`)
        .join('\n'),
    flushVars: () => {
      for (const name of Object.keys(macros.snapshotVars().local)) {
        macros.deleteVar(name)
      }
    },
    runQuickReply: async (name) => {
      const set = await findQuickReplySet(host, name)
      if (set === undefined) {
        throw new ScriptError(`Quick reply set "${name}" is not found`)
      }
      if (session.runningQuickReplies.has(set.id)) {
        throw new ScriptError(`/run recursion detected: "${set.name}" is already running`)
      }
      const script = set.commands
        .map((command) => command.trim())
        .filter((command) => command !== '')
        .join('\n')
      if (script === '') {
        return
      }
      session.runningQuickReplies.add(set.id)
      try {
        await runScript(script, env)
      } finally {
        session.runningQuickReplies.delete(set.id)
      }
    },
    applyRegex: (scriptName, text) => {
      const script = regexScripts.find(
        (candidate) => candidate.scriptName.toLowerCase() === scriptName.toLowerCase()
      )
      if (script === undefined) {
        return text
      }
      const skipped = createWarningSink()
      const result = runSlashRegex(text, script, regexDeps(expand, skipped))
      for (const message of skipped.messages()) {
        host.logger.warn('stscript.regex_script_skipped', {
          character: host.character,
          chatId: host.chatId,
          message,
        })
      }
      return result
    },
  }
  return env
}

/* --------------------------------- run ----------------------------------- */

const persistVariables = async (
  host: ScriptHost,
  before: { local: VariableMap; global: VariableMap },
  after: { local: VariableMap; global: VariableMap }
): Promise<boolean> => {
  const localsChanged = !sameVariables(before.local, after.local)
  if (localsChanged) {
    await mutateChatMetadata(host.ctx, host.character, host.chatId, (metadata) =>
      withChatVariables(metadata, withVariableChanges(metadata['variables'], before.local, after.local))
    )
  }
  if (!sameVariables(before.global, after.global)) {
    await updateTavernState(host.ctx, (current) => {
      const globals: Record<string, StateVariable> = { ...current.scriptGlobals }
      for (const name of Object.keys(before.global)) {
        if (!(name in after.global)) {
          Reflect.deleteProperty(globals, name)
        }
      }
      return { ...current, scriptGlobals: { ...globals, ...after.global } }
    })
  }
  return localsChanged
}

/**
 * Runs one STscript over the chat. Chat actions land as they run; the
 * variables the script wrote are stored when it ends, whether or not it ended
 * in an error.
 */
/** The member a group script acts as: the last speaker, else the first enabled card. */
const scriptSpeakerOf = async (
  ctx: TavernContext,
  groupName: string,
  log: ChatLogIR,
  group: { readonly members: readonly string[]; readonly disabledMembers: readonly string[] }
): Promise<string> => {
  const enabled = group.members.filter((member) => !group.disabledMembers.includes(member))
  const last = lastSpeakerOf(log)
  if (last !== null && enabled.includes(last) && (await findCharacterFile(ctx, last)) !== null) {
    return last
  }
  for (const member of enabled) {
    if ((await findCharacterFile(ctx, member)) !== null) {
      return member
    }
  }
  throw new Error(`no eligible group member: group "${groupName}" has no readable card`)
}

export const runTavernScript = async (host: ScriptHost, script: string): Promise<ScriptResultView> => {
  registerHostCommands()
  const { ctx } = host
  const state = await readTavernState(ctx)
  const log = await readChat(ctx, host.character, host.chatId)
  const group = chatGroupSnapshotOf(log.header.chat_metadata)
  const speaker =
    group === null ? host.character : await scriptSpeakerOf(ctx, host.character, log, group)
  const { card } = await readCharacter(ctx, speaker)
  const collectionWarnings: string[] = []
  const regexScripts = await collectRegexScripts(
    ctx,
    speaker,
    resolveChatPresetName(log.header.chat_metadata, state.activePreset),
    (message) => {
      collectionWarnings.push(message)
    }
  )
  for (const warning of collectionWarnings) {
    host.logger.warn('stscript.regex_script_skipped', {
      character: host.character,
      chatId: host.chatId,
      message: warning,
    })
  }
  const persona = state.activePersona === '' ? null : await readActivePersona(ctx, state)
  const macros = createMacroEngine(
    chatMacroInit({
      card: card.data,
      userName: state.userName,
      persona: persona?.description ?? '',
      messages: log.messages,
      localVariables: { ...chatVariablesOf(log.header.chat_metadata) },
      globalVariables: { ...state.scriptGlobals },
      chatId: host.chatId,
    })
  )
  const before = macros.snapshotVars()
  const session: ScriptSession = {
    generation: null,
    generationCommand: '',
    runningQuickReplies: new Set<string>(),
  }
  const env = createScriptEnv({ host, state, card, regexScripts, macros, session, canGenerate: true })
  const outcome = await runScript(script, env).then(
    (value): { readonly ok: true; readonly value: typeof value } => ({ ok: true, value }),
    (error: unknown): { readonly ok: false; readonly error: unknown } => ({ ok: false, error })
  )
  const variablesChanged = await persistVariables(host, before, macros.snapshotVars())
  if (!outcome.ok) {
    throw outcome.error
  }
  const chatChanged = outcome.value.chatChanged || variablesChanged
  const chat = chatChanged
    ? await storedChatView(
        host.logger,
        ctx,
        host.character,
        host.chatId,
        await readChat(ctx, host.character, host.chatId)
      )
    : null
  return { output: outcome.value.output, chat, generation: session.generation }
}
