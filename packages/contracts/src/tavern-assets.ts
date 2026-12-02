/**
 * Asset contracts: characters, world info, presets, personas, regex scripts and
 * quick replies. The shapes mirror the vendored SillyTavern IRs so the runtime can
 * map them without reinterpreting fields; unknown source fields travel in `extra`
 * bags so an edit-save-export round trip stays lossless.
 */

/** A JSR/TavernHelper JSON variable tree; it may nest objects and arrays. */
export type ScriptVariableTree = Readonly<Record<string, unknown>>

/** One JSR script-tree node (script or folder); unknown fields are preserved verbatim. */
export type ScriptTreeNode = Readonly<Record<string, unknown>>

/** The synthetic preset every fresh workspace starts with. */
export const DEFAULT_PRESET_NAME = 'Default'

/** Editable card fields. Unknown card data is preserved by the runtime on save. */
export interface CharacterCardInput {
  readonly name: string
  readonly description: string
  readonly personality: string
  readonly scenario: string
  readonly firstMes: string
  readonly alternateGreetings: readonly string[]
  readonly mesExample: string
  readonly creatorNotes: string
  readonly systemPrompt: string
  readonly postHistoryInstructions: string
  readonly tags: readonly string[]
  readonly creator: string
  readonly characterVersion: string
  readonly nickname: string
}

/** Listing row: cheap to build for every card, no card body on the wire. */
export interface CharacterSummary {
  readonly name: string
  /** V3 nickname, or `name` when the card has none. */
  readonly nickname: string
  /** Hash of the PNG container; null when the card is stored as JSON. */
  readonly avatarRevision: string | null
  readonly favorite: boolean
  readonly chatCount: number
  readonly tags: readonly string[]
}

export interface CharacterView {
  readonly name: string
  readonly fileName: string
  readonly spec: string
  readonly specVersion: string
  readonly card: CharacterCardInput
  /** `data.extensions.world` when it links a world info file. */
  readonly world: string | null
  readonly avatarRevision: string | null
  readonly favorite: boolean
  /** True when the write-once snapshot taken at import exists. */
  readonly hasOriginal: boolean
}

export interface AvatarBytes {
  readonly revision: string
  readonly bytes: Uint8Array
}

export interface FileBytes {
  readonly fileName: string
  readonly bytes: Uint8Array
}

export interface FileJson {
  readonly fileName: string
  readonly json: Readonly<Record<string, unknown>>
}

/**
 * One world info entry in the normalized ST-native shape. Numbers follow ST
 * encodings: position 0 before char, 1 after char, 2 top of author's note,
 * 3 bottom of author's note, 4 at depth, 5/6 around examples, 7 outlet;
 * role 0 system, 1 user, 2 assistant; logic 0 AND_ANY, 1 NOT_ALL, 2 NOT_ANY,
 * 3 AND_ALL.
 */
export interface WorldEntry {
  readonly uid: number
  readonly key: readonly string[]
  readonly keysecondary: readonly string[]
  readonly comment: string
  readonly content: string
  readonly constant: boolean
  readonly vectorized: boolean
  readonly selective: boolean
  readonly selectiveLogic: number
  readonly addMemo: boolean
  readonly order: number
  readonly position: number
  readonly disable: boolean
  readonly ignoreBudget: boolean
  readonly excludeRecursion: boolean
  readonly preventRecursion: boolean
  readonly delayUntilRecursion: number
  readonly probability: number
  readonly useProbability: boolean
  readonly depth: number
  readonly outletName: string
  readonly group: string
  readonly groupOverride: boolean
  readonly groupWeight: number
  readonly scanDepth: number | null
  readonly caseSensitive: boolean | null
  readonly matchWholeWords: boolean | null
  readonly useGroupScoring: boolean | null
  readonly automationId: string
  readonly role: number
  readonly sticky: number | null
  readonly cooldown: number | null
  readonly delay: number | null
  readonly triggers: readonly string[]
  readonly matchPersonaDescription: boolean
  readonly matchCharacterDescription: boolean
  readonly matchCharacterPersonality: boolean
  readonly matchCharacterDepthPrompt: boolean
  readonly matchScenario: boolean
  readonly matchCreatorNotes: boolean
  readonly extra: Readonly<Record<string, unknown>>
}

export interface WorldView {
  readonly name: string
  readonly entryCount: number
  readonly enabledCount: number
}

export interface WorldDetailView {
  readonly name: string
  readonly entries: readonly WorldEntry[]
  /** Top-level file keys other than `entries`; written back unchanged. */
  readonly extra: Readonly<Record<string, unknown>>
}

export type PresetKind =
  | 'chat-completion'
  | 'context'
  | 'instruct'
  | 'textgen-sampler'
  | 'sysprompt'
  | 'reasoning'
  | 'unknown'

export interface PresetView {
  readonly name: string
  readonly kind: PresetKind
  readonly promptCount: number
}

export type PresetPromptRole = 'system' | 'user' | 'assistant'

/** A content prompt or an injection marker of a chat-completion preset. */
export interface PresetPromptView {
  readonly name: string
  readonly identifier: string
  readonly role: PresetPromptRole
  readonly content: string
  readonly systemPrompt: boolean
  readonly marker: boolean
  readonly injectionPosition: number | null
  readonly injectionDepth: number | null
  readonly forbidOverrides: boolean
  readonly extra: Readonly<Record<string, unknown>>
}

export interface PresetOrderEntryView {
  readonly identifier: string
  readonly enabled: boolean
  readonly extra: Readonly<Record<string, unknown>>
}

export interface PresetOrderSetView {
  readonly characterId: number
  readonly order: readonly PresetOrderEntryView[]
  readonly extra: Readonly<Record<string, unknown>>
}

/** A sampler value as stored in a preset file. */
export type SamplerValue = number | string | boolean | readonly number[] | readonly string[]

/**
 * Sampling and format settings of a preset. The named keys are the ones the
 * runtime consumes; every other top-level preset key is carried in `extra`.
 * A null named key is omitted from the file on save.
 */
export interface PresetSampler {
  readonly temperature: number | null
  readonly topP: number | null
  readonly topK: number | null
  readonly minP: number | null
  readonly frequencyPenalty: number | null
  readonly presencePenalty: number | null
  readonly repetitionPenalty: number | null
  readonly maxContextTokens: number | null
  readonly maxResponseTokens: number | null
  readonly stream: boolean | null
  readonly stop: readonly string[] | null
  readonly squashSystemMessages: boolean | null
  readonly wiFormat: string | null
  readonly scenarioFormat: string | null
  readonly personalityFormat: string | null
  readonly groupNudgePrompt: string | null
  readonly extra: Readonly<Record<string, SamplerValue>>
}

export interface PresetDetailView {
  readonly name: string
  readonly kind: PresetKind
  readonly prompts: readonly PresetPromptView[]
  readonly promptOrder: readonly PresetOrderSetView[]
  readonly sampler: PresetSampler
}

/** The editable body of a chat-completion preset. */
export interface PresetBody {
  readonly prompts: readonly PresetPromptView[]
  readonly promptOrder: readonly PresetOrderSetView[]
  readonly sampler: PresetSampler
}

/** Persona injection position, following the ST encoding. */
export const PERSONA_POSITION = {
  /** Description lands on the `personaDescription` marker (default). */
  IN_PROMPT: 0,
  /** Injected into chat history at `depth` with `role`. */
  AT_DEPTH: 4,
  /** Top of the author's note block. */
  NOTE_TOP: 2,
  /** Bottom of the author's note block. */
  NOTE_BOTTOM: 3,
  /** Stored but never sent. */
  EXCLUDED: 9,
} as const

export interface PersonaView {
  readonly name: string
  readonly description: string
  readonly position: number
  readonly depth: number | null
  readonly role: number
  readonly title: string | null
  readonly avatarRevision: string | null
  readonly active: boolean
}

export interface PersonaInput {
  readonly name: string
  readonly description: string
  readonly position: number
  readonly depth: number | null
  readonly role: number
  readonly title: string | null
}

/** Regex placement ids as stored by ST: 1 user input, 2 AI output, 3 slash command, 5 world info, 6 reasoning. */
export const REGEX_PLACEMENT = {
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6,
} as const

export interface RegexScriptView {
  readonly id: string
  readonly scriptName: string
  readonly findRegex: string
  readonly replaceString: string
  readonly trimStrings: readonly string[]
  readonly placement: readonly number[]
  readonly disabled: boolean
  /** Display-layer only: never applied to what is saved or sent. */
  readonly markdownOnly: boolean
  /** Prompt-layer only: never changes the saved text. */
  readonly promptOnly: boolean
  readonly runOnEdit: boolean
  readonly substituteRegex: boolean
  readonly minDepth: number | null
  readonly maxDepth: number | null
  readonly extra: Readonly<Record<string, unknown>>
}

export type RegexScriptSource = 'global' | 'character' | 'preset'

/** The asset a materialized script belongs to; null for a global script. */
export interface RegexScriptOwner {
  readonly kind: 'character' | 'preset'
  readonly name: string
}

export interface RegexScriptEntry {
  readonly script: RegexScriptView
  readonly source: RegexScriptSource
  /** Owning character or preset name; null for global scripts. */
  readonly sourceName: string | null
  /** Asset whose activation enables the script; null when it is always global. */
  readonly owner: RegexScriptOwner | null
  /** True when the script is enabled for the current active character and preset. */
  readonly active: boolean
}

export interface QuickReplySetView {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly isGlobal: boolean
  readonly automationId: string
  /** One STscript line per command. */
  readonly commands: readonly string[]
}

/** Activation strategy of a group, following ST: 0 manual, 1 natural, 2 list order. */
export type GroupActivationStrategy = 0 | 1 | 2

/** Listing row of a group; the member list itself is only read through `group.read`. */
export interface GroupSummaryView {
  readonly name: string
  readonly memberCount: number
  readonly enabledCount: number
}

export interface GroupView {
  readonly name: string
  readonly members: readonly string[]
  readonly disabledMembers: readonly string[]
  readonly activationStrategy: GroupActivationStrategy
  readonly allowSelfResponses: boolean
  readonly autoModeDelay: number
  /** The chat the group last opened; empty before one was created. */
  readonly chatId: string
  readonly chats: readonly string[]
  /** Source fields this runtime does not interpret, preserved on save. */
  readonly extra: Readonly<Record<string, unknown>>
}

/** Editable group fields; the chat history and unknown source fields are not edited here. */
export interface GroupInput {
  readonly name: string
  readonly members: readonly string[]
  readonly disabledMembers: readonly string[]
  readonly activationStrategy: GroupActivationStrategy
  readonly allowSelfResponses: boolean
}

export interface TavernAssetMethodMap {
  readonly 'character.list': { readonly params: null; readonly result: readonly CharacterSummary[] }
  readonly 'character.read': { readonly params: { readonly name: string }; readonly result: CharacterView }
  readonly 'character.import': { readonly params: { readonly bytes: Uint8Array }; readonly result: CharacterView }
  readonly 'character.create': {
    readonly params: { readonly card: CharacterCardInput }
    readonly result: CharacterView
  }
  /** `name` is the current card name; a different `card.name` renames it and moves its chats. */
  readonly 'character.update': {
    readonly params: { readonly name: string; readonly card: CharacterCardInput }
    readonly result: CharacterView
  }
  readonly 'character.avatar': { readonly params: { readonly name: string }; readonly result: AvatarBytes }
  /** `bytes: null` removes the avatar and stores the card as JSON. */
  readonly 'character.avatar.set': {
    readonly params: { readonly name: string; readonly bytes: Uint8Array | null }
    readonly result: CharacterView
  }
  readonly 'character.duplicate': { readonly params: { readonly name: string }; readonly result: CharacterView }
  readonly 'character.favorite': {
    readonly params: { readonly name: string; readonly favorite: boolean }
    readonly result: CharacterSummary
  }
  readonly 'character.export': { readonly params: { readonly name: string }; readonly result: FileBytes }
  readonly 'character.raw': { readonly params: { readonly name: string }; readonly result: FileJson }
  /** The write-once snapshot taken at import; null when the card predates snapshots. */
  readonly 'character.original': { readonly params: { readonly name: string }; readonly result: FileJson | null }
  readonly 'character.restore': { readonly params: { readonly name: string }; readonly result: CharacterView }
  /** Deletes the card and every chat stored under it. */
  readonly 'character.delete': { readonly params: { readonly name: string }; readonly result: null }
  /**
   * Creates a card from a JSR/TavernHelper character object; `created` is false
   * when the name is already taken. The avatar, when present, must be PNG.
   */
  readonly 'character.createFromSt': {
    readonly params: {
      readonly name: string
      readonly character: Readonly<Record<string, unknown>>
      readonly avatar: Uint8Array | null
    }
    readonly result: { readonly created: boolean }
  }
  /** Replaces the given fields of a card from a JSR/TavernHelper character object, keeping the container. */
  readonly 'character.replaceFromSt': {
    readonly params: {
      readonly name: string
      readonly character: Readonly<Record<string, unknown>>
      readonly avatar: Uint8Array | null
    }
    readonly result: CharacterView
  }
  /** Deletes a card, optionally keeping its chat directory; false when no such card exists. */
  readonly 'character.deleteAsset': {
    readonly params: { readonly name: string; readonly deleteChats: boolean }
    readonly result: { readonly deleted: boolean }
  }
  readonly 'character.variables': {
    readonly params: { readonly name: string }
    readonly result: { readonly variables: ScriptVariableTree }
  }
  readonly 'character.variables.replace': {
    readonly params: { readonly name: string; readonly variables: ScriptVariableTree }
    readonly result: { readonly variables: ScriptVariableTree }
  }

  readonly 'world.list': { readonly params: null; readonly result: readonly WorldView[] }
  readonly 'world.create': { readonly params: { readonly name: string }; readonly result: WorldDetailView }
  readonly 'world.import': {
    readonly params: { readonly name: string; readonly json: Readonly<Record<string, unknown>> }
    readonly result: WorldDetailView
  }
  readonly 'world.read': { readonly params: { readonly name: string }; readonly result: WorldDetailView }
  readonly 'world.update': {
    readonly params: { readonly name: string; readonly entries: readonly WorldEntry[] }
    readonly result: WorldDetailView
  }
  readonly 'world.rename': { readonly params: { readonly name: string; readonly next: string }; readonly result: WorldView }
  readonly 'world.delete': { readonly params: { readonly name: string }; readonly result: null }
  readonly 'world.export': { readonly params: { readonly name: string }; readonly result: FileJson }

  readonly 'preset.list': { readonly params: null; readonly result: readonly PresetView[] }
  readonly 'preset.import': {
    readonly params: { readonly name: string; readonly json: Readonly<Record<string, unknown>> }
    readonly result: PresetView
  }
  readonly 'preset.read': { readonly params: { readonly name: string }; readonly result: PresetDetailView }
  /** Chat-completion presets only; other kinds are stored for import/export only. */
  readonly 'preset.update': {
    readonly params: { readonly name: string; readonly body: PresetBody }
    readonly result: PresetDetailView
  }
  readonly 'preset.rename': { readonly params: { readonly name: string; readonly next: string }; readonly result: PresetView }
  readonly 'preset.duplicate': { readonly params: { readonly name: string }; readonly result: PresetView }
  readonly 'preset.delete': { readonly params: { readonly name: string }; readonly result: null }
  readonly 'preset.export': { readonly params: { readonly name: string }; readonly result: FileJson }
  /** The JSR script tree stored in `extensions.tavern_helper.scripts`; missing means empty. */
  readonly 'preset.scripts': {
    readonly params: { readonly name: string }
    readonly result: { readonly scriptTrees: readonly ScriptTreeNode[] }
  }
  /** Replaces one preset's JSR script tree, keeping every other preset field. */
  readonly 'preset.scripts.put': {
    readonly params: { readonly name: string; readonly scriptTrees: readonly ScriptTreeNode[] }
    readonly result: { readonly scriptTrees: readonly ScriptTreeNode[] }
  }

  readonly 'persona.list': { readonly params: null; readonly result: readonly PersonaView[] }
  readonly 'persona.create': { readonly params: { readonly input: PersonaInput }; readonly result: PersonaView }
  /** `name` is the current persona name; a different `input.name` renames it. */
  readonly 'persona.update': {
    readonly params: { readonly name: string; readonly input: PersonaInput }
    readonly result: PersonaView
  }
  readonly 'persona.delete': { readonly params: { readonly name: string }; readonly result: null }
  /** `name: null` clears the active persona. */
  readonly 'persona.activate': { readonly params: { readonly name: string | null }; readonly result: null }
  readonly 'persona.avatar': { readonly params: { readonly name: string }; readonly result: AvatarBytes }
  readonly 'persona.avatar.set': {
    readonly params: { readonly name: string; readonly bytes: Uint8Array | null }
    readonly result: PersonaView
  }
  /** Imports a PNG that carries a character card and takes its description as the persona. */
  readonly 'persona.import': { readonly params: { readonly bytes: Uint8Array }; readonly result: PersonaView }

  /**
   * Global scripts plus the ones embedded in `character` and in that character's
   * active preset. `character: null` lists the global table only.
   */
  readonly 'regex.list': {
    readonly params: { readonly character: string | null }
    readonly result: readonly RegexScriptEntry[]
  }
  /** Replaces the global table. */
  readonly 'regex.save': {
    readonly params: { readonly scripts: readonly RegexScriptView[] }
    readonly result: readonly RegexScriptEntry[]
  }
  /** Replaces one card's or preset's embedded regex scripts. */
  readonly 'regex.saveSource': {
    readonly params: {
      readonly source: 'character' | 'preset'
      readonly name: string
      readonly scripts: readonly RegexScriptView[]
    }
    readonly result: readonly RegexScriptView[]
  }
  /** Accepts any ST regex export shape (array, `{regex_scripts}`, single script) and merges by script name. */
  readonly 'regex.import': { readonly params: { readonly input: unknown }; readonly result: readonly RegexScriptEntry[] }
  readonly 'regex.export': { readonly params: null; readonly result: { readonly fileName: string; readonly json: readonly unknown[] } }

  readonly 'quickReplies.list': { readonly params: null; readonly result: readonly QuickReplySetView[] }
  /** Replaces the whole quick reply table. */
  readonly 'quickReplies.save': {
    readonly params: { readonly sets: readonly QuickReplySetView[] }
    readonly result: readonly QuickReplySetView[]
  }

  readonly 'group.list': { readonly params: null; readonly result: readonly GroupSummaryView[] }
  readonly 'group.read': { readonly params: { readonly name: string }; readonly result: GroupView }
  /** Refuses a name already used by a character or another group. */
  readonly 'group.create': { readonly params: { readonly input: GroupInput }; readonly result: GroupView }
  /** `name` is the current group name; `input.name` must match it. */
  readonly 'group.update': {
    readonly params: { readonly name: string; readonly input: GroupInput }
    readonly result: GroupView
  }
  /** Deletes the group definition only; its chats stay and keep their member snapshot. */
  readonly 'group.delete': { readonly params: { readonly name: string }; readonly result: null }
  /** Accepts an ST group JSON file; numeric member ids cannot be resolved and are dropped. */
  readonly 'group.import': { readonly params: { readonly bytes: Uint8Array }; readonly result: GroupView }
  readonly 'group.export': { readonly params: { readonly name: string }; readonly result: FileBytes }
}
