/**
 * Group handlers: the ST group files under `groups/`. Members are character
 * names, so a group can only reference imported cards; a group name shares the
 * `chats/<name>` namespace with characters and is refused when a card owns it.
 */

import type { GroupInput } from '@dsc/contracts'
import type { GroupIR } from '@dsh-soulmojito/format'
import type { Decoder } from '../../protocol/decode.js'
import {
  array,
  boolean,
  bytes,
  decode,
  literal,
  nonEmptyString,
  object,
  union,
} from '../../protocol/decode.js'
import {
  deleteGroup,
  exportGroup,
  findCharacterFile,
  groupExists,
  importGroup,
  listGroups,
  putGroup,
  readGroup,
  safeSegment,
} from '../store.js'
import type { TavernContext } from '../store.js'
import { toGroupSummaryView, toGroupView } from '../views.js'
import type { TavernHandlerTable } from './context.js'

const groupInputSchema: Decoder<GroupInput> = object({
  name: nonEmptyString,
  members: array(nonEmptyString),
  disabledMembers: array(nonEmptyString),
  activationStrategy: union([literal(0), literal(1), literal(2)], '0, 1 or 2'),
  allowSelfResponses: boolean,
})

const createSchema = object({ input: groupInputSchema })
const updateSchema = object({ name: nonEmptyString, input: groupInputSchema })
const nameSchema = object({ name: nonEmptyString })
const importSchema = object({ bytes })

/** Refuses a group name a character already uses: both own `chats/<name>/`. */
const requireGroupNameFree = async (ctx: TavernContext, name: string): Promise<string> => {
  const safe = safeSegment(name, 'group name')
  if (await findCharacterFile(ctx, safe)) {
    throw new Error(`Cannot use "${safe}" as a group name: a character with that name already exists`)
  }
  return safe
}

/**
 * Validates the editable fields: unique members, every member an imported card,
 * and disabled members a subset of the members. Disabled cards stay valid
 * members, so re-enabling them needs no re-import. Returns the trimmed fields
 * that are safe to store.
 */
const validateGroupInput = async (ctx: TavernContext, input: GroupInput): Promise<GroupInput> => {
  const members: string[] = []
  const seen = new Set<string>()
  for (const member of input.members) {
    const name = member.trim()
    if (name === '') {
      throw new Error('A group member name must not be blank')
    }
    if (seen.has(name)) {
      throw new Error(`Group member "${name}" is listed twice`)
    }
    seen.add(name)
    if ((await findCharacterFile(ctx, name)) === null) {
      throw new Error(`Group member "${name}" is not an imported character`)
    }
    members.push(name)
  }
  const disabledMembers = input.disabledMembers.map((member) => member.trim())
  for (const member of disabledMembers) {
    if (!seen.has(member)) {
      throw new Error(`Disabled member "${member}" is not a member of the group`)
    }
  }
  return { ...input, members, disabledMembers }
}

const definedGroup = (name: string, input: GroupInput, existing: GroupIR | null): GroupIR => ({
  id: existing?.id ?? `group-${name}`,
  name,
  members: [...input.members],
  allowSelfResponses: input.allowSelfResponses,
  activationStrategy: input.activationStrategy,
  disabledMembers: [...input.disabledMembers],
  chatId: existing?.chatId ?? '',
  chats: [...(existing?.chats ?? [])],
  autoModeDelay: existing?.autoModeDelay ?? 3,
  ...(existing?.extra === undefined ? {} : { extra: existing.extra }),
})

export const groupHandlers: TavernHandlerTable = {
  'group.list': async (ctx) => (await listGroups(ctx)).map(toGroupSummaryView),
  'group.read': async (ctx, params) =>
    toGroupView(await readGroup(ctx, decode(params, nameSchema, 'group.read.params').name)),
  'group.create': async (ctx, params) => {
    const { input } = decode(params, createSchema, 'group.create.params')
    const name = await requireGroupNameFree(ctx, input.name)
    if (await groupExists(ctx, name)) {
      throw new Error(`Group "${name}" already exists`)
    }
    const validated = await validateGroupInput(ctx, input)
    return toGroupView(await putGroup(ctx, definedGroup(name, validated, null)))
  },
  'group.update': async (ctx, params) => {
    const { name, input } = decode(params, updateSchema, 'group.update.params')
    const existing = await readGroup(ctx, name)
    if (input.name.trim() !== existing.name) {
      throw new Error(
        `group.update cannot rename "${existing.name}" to "${input.name.trim()}": delete and re-create the group instead`
      )
    }
    const safe = await requireGroupNameFree(ctx, input.name)
    const validated = await validateGroupInput(ctx, input)
    return toGroupView(await putGroup(ctx, definedGroup(safe, validated, existing)))
  },
  'group.delete': async (ctx, params) => {
    await deleteGroup(ctx, decode(params, nameSchema, 'group.delete.params').name)
    return null
  },
  'group.import': async (ctx, params) => {
    const { bytes: uploaded } = decode(params, importSchema, 'group.import.params')
    const imported = importGroup(uploaded)
    const name = await requireGroupNameFree(ctx, imported.name)
    const validated = await validateGroupInput(ctx, {
      name,
      members: imported.members,
      disabledMembers: imported.disabledMembers,
      activationStrategy: imported.activationStrategy,
      allowSelfResponses: imported.allowSelfResponses,
    })
    return toGroupView(
      await putGroup(ctx, {
        ...imported,
        name,
        members: [...validated.members],
        disabledMembers: [...validated.disabledMembers],
      })
    )
  },
  'group.export': async (ctx, params) => exportGroup(ctx, decode(params, nameSchema, 'group.export.params').name),
}
