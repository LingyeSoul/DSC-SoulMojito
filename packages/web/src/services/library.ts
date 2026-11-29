import type {
  CharacterCardInput,
  CharacterView,
  PersonaInput,
  PersonaView,
  PresetBody,
  PresetDetailView,
  QuickReplySetView,
  RegexScriptView,
  TavernParams,
  WorldDetailView,
  WorldEntry,
} from '@dsc/contracts'
import { downloadBytes, downloadJson } from '../utils/download.js'
import { readBackupBytes, readFileBytes, readFileJson, readJsonObject } from '../utils/files.js'
import { reportError } from './chat/report.js'
import { invalidatePresetDetails } from './chat/runs.js'
import { refreshWorkspace } from './chat/workspace.js'
import { tavernRpc } from './tavern/rpc.js'

/**
 * Library operations over the Tavern runtime. Every mutator refreshes the
 * workspace afterwards so the sidebar, the start screen and the open chat see
 * the change; a failure is reported with the action that caused it and rethrown,
 * so a caller never mistakes a failed write for a saved one.
 */

const attempt = async <T>(action: Parameters<typeof reportError>[0], run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    reportError(action, error)
    throw error
  }
}

/* ------------------------------ characters ------------------------------ */

const emptyCard = (name: string): CharacterCardInput => ({
  name,
  description: '',
  personality: '',
  scenario: '',
  firstMes: '',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  systemPrompt: '',
  postHistoryInstructions: '',
  tags: [],
  creator: '',
  characterVersion: '',
  nickname: '',
})

/** The card a new character starts from; the user fills in the rest in the editor. */
export const newCard = (name: string): CharacterCardInput => emptyCard(name)

export const readCharacter = (name: string): Promise<CharacterView> =>
  attempt('actionLoadCharacter', () => tavernRpc.call('character.read', { name }))

export const saveCharacter = async (name: string, card: CharacterCardInput): Promise<CharacterView> =>
  attempt('actionUpdateCharacter', async () => {
    const view = await tavernRpc.call('character.update', { name, card })
    await refreshWorkspace()
    return view
  })

export const createCharacter = async (card: CharacterCardInput): Promise<CharacterView> =>
  attempt('actionCreateCharacter', async () => {
    const view = await tavernRpc.call('character.create', { card })
    await refreshWorkspace()
    return view
  })

export const duplicateCharacter = async (name: string): Promise<CharacterView> =>
  attempt('actionUpdateCharacter', async () => {
    const view = await tavernRpc.call('character.duplicate', { name })
    await refreshWorkspace()
    return view
  })

export const removeCharacter = async (name: string): Promise<void> =>
  attempt('actionDeleteCharacter', async () => {
    await tavernRpc.call('character.delete', { name })
    await refreshWorkspace()
  })

export const setCharacterAvatar = async (name: string, file: File): Promise<CharacterView> =>
  attempt('actionUpdateCharacter', async () => {
    const view = await tavernRpc.call('character.avatar.set', { name, bytes: await readFileBytes(file) })
    await refreshWorkspace()
    return view
  })

export const removeCharacterAvatar = async (name: string): Promise<CharacterView> =>
  attempt('actionUpdateCharacter', async () => {
    const view = await tavernRpc.call('character.avatar.set', { name, bytes: null })
    await refreshWorkspace()
    return view
  })

export const restoreCharacter = async (name: string): Promise<CharacterView> =>
  attempt('actionUpdateCharacter', async () => {
    const view = await tavernRpc.call('character.restore', { name })
    await refreshWorkspace()
    return view
  })

export const exportCharacter = async (name: string): Promise<void> =>
  attempt('actionExportCharacter', async () => {
    const file = await tavernRpc.call('character.export', { name })
    const isPng = file.fileName.toLowerCase().endsWith('.png')
    downloadBytes(file.fileName, file.bytes, isPng ? 'image/png' : 'application/json')
  })

/* -------------------------------- worlds -------------------------------- */

export const createWorld = async (name: string): Promise<WorldDetailView> =>
  attempt('actionCreateWorld', async () => {
    const world = await tavernRpc.call('world.create', { name })
    await refreshWorkspace()
    return world
  })

export const importWorld = async (name: string, file: File): Promise<WorldDetailView> =>
  attempt('actionImportWorld', async () => {
    const json = await readJsonObject(file, 'a world info file')
    const world = await tavernRpc.call('world.import', { name, json })
    await refreshWorkspace()
    return world
  })

export const readWorld = (name: string): Promise<WorldDetailView> =>
  attempt('actionLoadWorld', () => tavernRpc.call('world.read', { name }))

export const saveWorld = async (name: string, entries: readonly WorldEntry[]): Promise<WorldDetailView> =>
  attempt('actionSaveWorld', async () => {
    const world = await tavernRpc.call('world.update', { name, entries })
    await refreshWorkspace()
    return world
  })

export const renameWorld = async (name: string, next: string): Promise<void> =>
  attempt('actionRenameWorld', async () => {
    await tavernRpc.call('world.rename', { name, next })
    await refreshWorkspace()
  })

export const removeWorld = async (name: string): Promise<void> =>
  attempt('actionDeleteWorld', async () => {
    await tavernRpc.call('world.delete', { name })
    await refreshWorkspace()
  })

export const exportWorld = async (name: string): Promise<void> =>
  attempt('actionExportWorld', async () => {
    const file = await tavernRpc.call('world.export', { name })
    downloadJson(file.fileName, file.json)
  })

/* ------------------------------- presets -------------------------------- */

/**
 * Drops the request-side cache of preset bodies before a preset is written. Every writer calls
 * it first: a request started after the write must read the new values even if the refresh that
 * follows the write fails.
 */
const presetWillChange = (): void => invalidatePresetDetails()

export const importPreset = async (file: File): Promise<void> =>
  attempt('actionImportPreset', async () => {
    const json = await readJsonObject(file, 'a preset file')
    const name = file.name.replace(/\.json$/i, '')
    presetWillChange()
    await tavernRpc.call('preset.import', { name, json })
    await refreshWorkspace()
  })

export const readPreset = (name: string): Promise<PresetDetailView> =>
  attempt('actionLoadPreset', () => tavernRpc.call('preset.read', { name }))

export const savePreset = async (name: string, body: PresetBody): Promise<PresetDetailView> =>
  attempt('actionSavePreset', async () => {
    presetWillChange()
    const preset = await tavernRpc.call('preset.update', { name, body })
    await refreshWorkspace()
    return preset
  })

export const renamePreset = async (name: string, next: string): Promise<void> =>
  attempt('actionRenamePreset', async () => {
    presetWillChange()
    await tavernRpc.call('preset.rename', { name, next })
    await refreshWorkspace()
  })

export const duplicatePreset = async (name: string): Promise<void> =>
  attempt('actionUpdatePreset', async () => {
    presetWillChange()
    await tavernRpc.call('preset.duplicate', { name })
    await refreshWorkspace()
  })

export const removePreset = async (name: string): Promise<void> =>
  attempt('actionDeletePreset', async () => {
    presetWillChange()
    await tavernRpc.call('preset.delete', { name })
    await refreshWorkspace()
  })

export const exportPreset = async (name: string): Promise<void> =>
  attempt('actionExportPreset', async () => {
    const file = await tavernRpc.call('preset.export', { name })
    downloadJson(file.fileName, file.json)
  })

/* ------------------------------- personas ------------------------------- */

export const createPersona = async (input: PersonaInput): Promise<PersonaView> =>
  attempt('actionCreatePersona', async () => {
    const persona = await tavernRpc.call('persona.create', { input })
    await refreshWorkspace()
    return persona
  })

export const savePersona = async (name: string, input: PersonaInput): Promise<PersonaView> =>
  attempt('actionUpdatePersona', async () => {
    const persona = await tavernRpc.call('persona.update', { name, input })
    await refreshWorkspace()
    return persona
  })

export const removePersona = async (name: string): Promise<void> =>
  attempt('actionDeletePersona', async () => {
    await tavernRpc.call('persona.delete', { name })
    await refreshWorkspace()
  })

export const activatePersona = async (name: string | null): Promise<void> =>
  attempt('actionUpdatePersona', async () => {
    await tavernRpc.call('persona.activate', { name })
    await refreshWorkspace()
  })

export const importPersona = async (file: File): Promise<PersonaView> =>
  attempt('actionImportPersona', async () => {
    const persona = await tavernRpc.call('persona.import', { bytes: await readFileBytes(file) })
    await refreshWorkspace()
    return persona
  })

/* -------------------------------- regex --------------------------------- */

export const saveRegexScripts = async (scripts: readonly RegexScriptView[]): Promise<void> =>
  attempt('actionSaveRegex', async () => {
    await tavernRpc.call('regex.save', { scripts })
  })

export const importRegex = async (file: File): Promise<void> =>
  attempt('actionImportRegex', async () => {
    await tavernRpc.call('regex.import', { input: await readFileJson(file) })
  })

export const exportRegex = async (): Promise<void> =>
  attempt('actionExportRegex', async () => {
    const file = await tavernRpc.call('regex.export', null)
    downloadJson(file.fileName, file.json)
  })

/* ----------------------------- quick replies ---------------------------- */

export const saveQuickReplies = async (sets: readonly QuickReplySetView[]): Promise<void> =>
  attempt('actionSaveQuickReplies', async () => {
    await tavernRpc.call('quickReplies.save', { sets })
  })

/* -------------------------------- backup -------------------------------- */

export const exportBackup = async (): Promise<void> =>
  attempt('actionExportBackup', async () => {
    const archive = await tavernRpc.call('backup.export', null)
    downloadBytes(archive.fileName, archive.bytes, 'application/zip')
  })

/** Sends an archive to the runtime and reloads the workspace around what it changed. */
const restoreArchive = async (
  file: File,
  params: (bytes: Uint8Array) => TavernParams<'backup.import'>
): Promise<number> =>
  attempt('actionImportBackup', async () => {
    const result = await tavernRpc.call('backup.import', params(await readBackupBytes(file)))
    // The archive may bring presets or remove some: the next request must read the presets as they are now.
    presetWillChange()
    await refreshWorkspace()
    return result.imported
  })

/** Adds what the archive holds to the library. */
export const mergeBackup = (file: File): Promise<number> =>
  restoreArchive(file, (bytes) => ({ bytes, replace: false }))

/** Restores the archive in place of the library's content. */
export const replaceLibraryWithBackup = (file: File): Promise<number> =>
  restoreArchive(file, (bytes) => ({ bytes, replace: true }))
