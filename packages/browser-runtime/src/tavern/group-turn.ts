/**
 * Group chat turns: which member answers a generation, and how the stored
 * transcript is reshaped for that speaker. The stored transcript keeps every
 * member as an assistant message; only the request sees the other members as
 * prefixed user turns.
 */

import type { CharacterCardIR, ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { buildGroupTurn, pickGroupMember } from '@dsh-soulmojito/pipeline'
import { getGroup, readCharacter } from './store.js'
import type { TavernContext } from './store.js'

/** Cards without a usable talkativeness read as the ST default. */
export const talkativenessOf = (card: CharacterCardIR): number => {
  const raw = card.data.extensions['talkativeness']
  const parsed =
    typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0.5
}

/** The member of the last assistant message, or null when the chat has no reply yet. */
export const lastSpeakerOf = (log: ChatLogIR): string | null => {
  for (let index = log.messages.length - 1; index >= 0; index -= 1) {
    const message = log.messages[index]
    if (message !== undefined && message.is_user !== true && message.is_system !== true) {
      return message.name
    }
  }
  return null
}

export interface ResolveGroupSpeakerInput {
  readonly ctx: TavernContext
  readonly groupName: string
  readonly members: readonly string[]
  readonly disabledMembers: readonly string[]
  readonly log: ChatLogIR
  /** True for regenerate and continue: the reply stays with the member that spoke last. */
  readonly preferLastSpeaker: boolean
  /** Member named by `/trigger <member>` or the UI; null lets the strategy choose. */
  readonly triggerMember: string | null
  /** Random source of NATURAL; tests pin it, the runtime leaves it to Math.random. */
  readonly rng?: () => number
}

/**
 * Picks the member a generation answers as. An explicit member wins when it is
 * enabled; regenerate and continue keep the last speaker; otherwise the group's
 * strategy decides, and MANUAL without an explicit member refuses to guess.
 */
export const resolveGroupSpeaker = async (input: ResolveGroupSpeakerInput): Promise<string> => {
  const definition = await getGroup(input.ctx, input.groupName)
  const enabled = input.members.filter((member) => !input.disabledMembers.includes(member))
  const noMember = (detail: string): Error =>
    new Error(`no eligible group member: group "${input.groupName}" ${detail}`)
  if (enabled.length === 0) {
    throw noMember('has no enabled member')
  }
  if (input.triggerMember !== null) {
    const explicit = input.triggerMember.trim()
    if (!enabled.includes(explicit)) {
      throw noMember(`does not have "${explicit}" as an enabled member`)
    }
    return explicit
  }
  const lastSpeaker = lastSpeakerOf(input.log)
  if (input.preferLastSpeaker && lastSpeaker !== null && enabled.includes(lastSpeaker)) {
    return lastSpeaker
  }
  const strategy = definition?.activationStrategy ?? 1
  const weights = new Map<string, number>()
  if (strategy === 1) {
    for (const member of enabled) {
      weights.set(member, talkativenessOf((await readCharacter(input.ctx, member)).card))
    }
  }
  const chosen = pickGroupMember({
    strategy,
    members: [...input.members],
    disabled: [...input.disabledMembers],
    talkativeness: (member) => weights.get(member) ?? 0.5,
    ...(lastSpeaker === null ? {} : { lastSpeaker }),
    allowSelfResponses: definition?.allowSelfResponses ?? false,
    ...(input.rng === undefined ? {} : { rng: input.rng }),
  })
  if (chosen === undefined) {
    throw noMember(`selected no member with activation strategy ${String(strategy)}`)
  }
  return chosen
}

export interface GroupTurnInput {
  readonly speaker: string
  readonly messages: readonly ChatMessage[]
  readonly members: readonly string[]
  readonly userName: string
  /** The preset's `group_nudge_prompt`; null or empty adds no nudge. */
  readonly nudgePrompt: string | null
}

/**
 * The history a group request is built from: the speaker's messages stay
 * assistant, the other members become prefixed user turns, and the preset nudge
 * is appended as a final user turn. The nudge is never stored.
 */
export const groupTurnMessages = (input: GroupTurnInput): readonly ChatMessage[] => {
  const turn = buildGroupTurn({
    speaker: input.speaker,
    messages: [...input.messages],
    members: [...input.members],
    userName: input.userName,
    ...(input.nudgePrompt === null || input.nudgePrompt === '' ? {} : { groupNudgePrompt: input.nudgePrompt }),
  })
  if (turn.nudge === undefined) {
    return turn.messages
  }
  return [
    ...turn.messages,
    {
      name: 'system',
      is_user: true,
      is_system: false,
      send_date: new Date().toISOString(),
      mes: turn.nudge.content,
    },
  ]
}