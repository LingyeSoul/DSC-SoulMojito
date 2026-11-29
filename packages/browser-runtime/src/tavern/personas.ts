/**
 * Persona storage: one JSON file per persona under `personas/`, with an optional
 * avatar PNG under `personas/avatars/`. The file stem is the persona's identity;
 * the wire view adds the active flag and the avatar revision, which live outside
 * the file.
 */

import type { AvatarBytes, PersonaInput, PersonaView } from '@dsc/contracts'
import { PERSONA_POSITION } from '@dsc/contracts'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { decodeCharacterCard, isPng } from '@dsh-soulmojito/format'
import type { Decoder } from '../protocol/decode.js'
import { DecodeError, integer, nonEmptyString, nullable, object, string } from '../protocol/decode.js'
import { hashBytes } from '../fs/atomic.js'
import { freeNumberedName } from './naming.js'
import { readTavernState, updateTavernState } from './state.js'
import type { TavernState } from './state.js'
import {
  ensureDir,
  listNames,
  readOptional,
  removeFileIfPresent,
  safeSegment,
  writeJson,
} from './store.js'
import type { TavernContext } from './store.js'

export type PersonaRecord = PersonaInput

export const personaSchema: Decoder<PersonaRecord> = object({
  name: nonEmptyString,
  description: string,
  position: integer(0, null),
  depth: nullable(integer(0, null)),
  role: integer(0, 2),
  title: nullable(string),
})

const decoder = new TextDecoder()

const personasDirectory = (ctx: TavernContext): string => `${ctx.root}/personas`
const avatarsDirectory = (ctx: TavernContext): string => `${ctx.root}/personas/avatars`

const personaPath = (ctx: TavernContext, name: string): string => `${personasDirectory(ctx)}/${name}.json`
const avatarPath = (ctx: TavernContext, name: string): string => `${avatarsDirectory(ctx)}/${name}.png`

const ensurePersonaDirs = async (ctx: TavernContext): Promise<void> => {
  await ensureDir(ctx.fs, personasDirectory(ctx))
  await ensureDir(ctx.fs, avatarsDirectory(ctx))
}

/** Reads one persona; null when no file of that name exists. */
export const readPersona = async (ctx: TavernContext, name: string): Promise<PersonaRecord | null> => {
  const safe = safeSegment(name, 'persona name')
  const bytes = await readOptional(ctx.fs, personaPath(ctx, safe))
  if (bytes === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error(`Persona file "${safe}.json" is not valid JSON`, { cause })
  }
  try {
    return { ...personaSchema.read(parsed, `persona "${safe}"`), name: safe }
  } catch (error) {
    if (error instanceof DecodeError) {
      throw new Error(`Persona file "${safe}.json" is invalid: ${error.message}`, { cause: error })
    }
    throw error
  }
}

/** Hash of the persona avatar PNG; null when the persona has no avatar. */
export const readPersonaAvatarRevision = async (
  ctx: TavernContext,
  name: string
): Promise<string | null> => {
  const bytes = await readOptional(ctx.fs, avatarPath(ctx, safeSegment(name, 'persona name')))
  return bytes === null ? null : hashBytes(bytes)
}

/** Persona file stems, sorted. */
export const listPersonaNames = async (ctx: TavernContext): Promise<string[]> =>
  (await listNames(ctx.fs, personasDirectory(ctx)))
    .filter((fileName) => fileName.endsWith('.json'))
    .map((fileName) => fileName.slice(0, -'.json'.length))
    .sort()

/** A persona record with its name normalized to the file stem it is stored under. */
const personaRecord = (input: PersonaInput): PersonaRecord => ({
  ...input,
  name: safeSegment(input.name, 'persona name'),
})

const writePersonaFile = async (ctx: TavernContext, record: PersonaRecord): Promise<void> => {
  await ensurePersonaDirs(ctx)
  await writeJson(ctx.writer, personaPath(ctx, record.name), record)
}

const readPersonaView = async (
  ctx: TavernContext,
  name: string,
  activePersona: string
): Promise<PersonaView> => {
  const record = await readPersona(ctx, name)
  if (record === null) {
    throw new Error(`Persona not found: ${name}`)
  }
  return {
    ...record,
    avatarRevision: await readPersonaAvatarRevision(ctx, record.name),
    active: activePersona === record.name,
  }
}

const UNSAFE_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g

/** A persona name derived from free text: characters a file name cannot hold become `_`. */
const derivedPersonaName = (base: string): string => {
  const cleaned = base.replace(UNSAFE_FILE_CHARS, '_').trim()
  if (cleaned === '' || cleaned === '.' || cleaned === '..') {
    return 'Persona'
  }
  return safeSegment(cleaned, 'persona name')
}

/**
 * Older builds kept the persona as inline text in `state.json`. The first
 * listing on a workspace that has no persona file turns that text into a
 * persona named after the user and makes it active; the inline text is left
 * untouched. Returns the active persona name after the migration.
 */
const migrateLegacyPersona = async (ctx: TavernContext, state: TavernState): Promise<string> => {
  const taken = new Set(await listPersonaNames(ctx))
  if (state.persona.trim() === '' || taken.size > 0) {
    return state.activePersona
  }
  const base = derivedPersonaName(state.userName)
  const name = freeNumberedName(base, (candidate) => taken.has(candidate))
  await writePersonaFile(ctx, {
    name,
    description: state.persona,
    position: PERSONA_POSITION.IN_PROMPT,
    depth: null,
    role: 0,
    title: null,
  })
  return (await updateTavernState(ctx, (current) => ({ ...current, activePersona: name }))).activePersona
}

export const listPersonas = async (ctx: TavernContext): Promise<readonly PersonaView[]> => {
  const activePersona = await migrateLegacyPersona(ctx, await readTavernState(ctx))
  const names = await listPersonaNames(ctx)
  return Promise.all(names.map((name) => readPersonaView(ctx, name, activePersona)))
}

export const createPersona = async (ctx: TavernContext, input: PersonaInput): Promise<PersonaView> => {
  const record = personaRecord(input)
  if ((await readPersona(ctx, record.name)) !== null) {
    throw new Error(`Persona "${record.name}" already exists`)
  }
  await writePersonaFile(ctx, record)
  return readPersonaView(ctx, record.name, (await readTavernState(ctx)).activePersona)
}

/** Saves a persona; a different `input.name` renames it and moves its avatar. */
export const updatePersona = async (
  ctx: TavernContext,
  name: string,
  input: PersonaInput
): Promise<PersonaView> => {
  const currentName = safeSegment(name, 'persona name')
  if ((await readPersona(ctx, currentName)) === null) {
    throw new Error(`Persona not found: ${name}`)
  }
  const record = personaRecord(input)
  if (record.name === currentName) {
    await writePersonaFile(ctx, record)
    return readPersonaView(ctx, record.name, (await readTavernState(ctx)).activePersona)
  }
  if ((await readPersona(ctx, record.name)) !== null) {
    throw new Error(
      `Cannot rename persona "${currentName}" to "${record.name}": a persona named "${record.name}" already exists`
    )
  }
  await writePersonaFile(ctx, record)
  await removeFileIfPresent(ctx.fs, personaPath(ctx, currentName))
  const avatar = await readOptional(ctx.fs, avatarPath(ctx, currentName))
  if (avatar !== null) {
    await ensurePersonaDirs(ctx)
    await ctx.writer.write(avatarPath(ctx, record.name), avatar)
    await removeFileIfPresent(ctx.fs, avatarPath(ctx, currentName))
  }
  const state = await updateTavernState(ctx, (current) =>
    current.activePersona === currentName ? { ...current, activePersona: record.name } : current
  )
  return readPersonaView(ctx, record.name, state.activePersona)
}

export const deletePersona = async (ctx: TavernContext, name: string): Promise<void> => {
  const safe = safeSegment(name, 'persona name')
  if (!(await removeFileIfPresent(ctx.fs, personaPath(ctx, safe)))) {
    throw new Error(`Persona not found: ${name}`)
  }
  await removeFileIfPresent(ctx.fs, avatarPath(ctx, safe))
  await updateTavernState(ctx, (current) =>
    current.activePersona === safe ? { ...current, activePersona: '' } : current
  )
}

/** Selects the active persona; null clears it, and a name must belong to an existing persona. */
export const activatePersona = async (ctx: TavernContext, name: string | null): Promise<void> => {
  const next = name === null ? '' : safeSegment(name, 'persona name')
  if (next !== '' && (await readPersona(ctx, next)) === null) {
    throw new Error(`Persona not found: ${name}`)
  }
  await updateTavernState(ctx, (current) => ({ ...current, activePersona: next }))
}

export const readPersonaAvatar = async (ctx: TavernContext, name: string): Promise<AvatarBytes> => {
  const safe = safeSegment(name, 'persona name')
  if ((await readPersona(ctx, safe)) === null) {
    throw new Error(`Persona not found: ${name}`)
  }
  const bytes = await readOptional(ctx.fs, avatarPath(ctx, safe))
  if (bytes === null) {
    throw new Error(`Persona "${safe}" has no avatar`)
  }
  return { revision: hashBytes(bytes), bytes }
}

/** Sets the avatar to a PNG, or removes it when `bytes` is null. */
export const setPersonaAvatar = async (
  ctx: TavernContext,
  name: string,
  bytes: Uint8Array | null
): Promise<PersonaView> => {
  const safe = safeSegment(name, 'persona name')
  if ((await readPersona(ctx, safe)) === null) {
    throw new Error(`Persona not found: ${name}`)
  }
  if (bytes === null) {
    await removeFileIfPresent(ctx.fs, avatarPath(ctx, safe))
  } else {
    if (!isPng(bytes)) {
      throw new Error(`The avatar for persona "${safe}" must be a PNG image`)
    }
    await ensurePersonaDirs(ctx)
    await ctx.writer.write(avatarPath(ctx, safe), bytes)
  }
  return readPersonaView(ctx, safe, (await readTavernState(ctx)).activePersona)
}

/**
 * Imports a PNG that carries a character card: the persona takes the card's
 * name and description, and the PNG itself becomes its avatar. A persona of the
 * same name is replaced, as in DSH.
 */
export const importPersonaPng = async (ctx: TavernContext, bytes: Uint8Array): Promise<PersonaView> => {
  if (!isPng(bytes)) {
    throw new Error('Persona import requires a PNG image')
  }
  let card: CharacterCardIR
  try {
    card = decodeCharacterCard(bytes)
  } catch (cause) {
    throw new Error('Persona import requires a PNG that carries a character card', { cause })
  }
  const record = personaRecord({
    name: card.data.name,
    description: card.data.description,
    position: PERSONA_POSITION.IN_PROMPT,
    depth: null,
    role: 0,
    title: null,
  })
  await writePersonaFile(ctx, record)
  await ensurePersonaDirs(ctx)
  await ctx.writer.write(avatarPath(ctx, record.name), bytes)
  return readPersonaView(ctx, record.name, (await readTavernState(ctx)).activePersona)
}
