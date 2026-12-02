import { describe, expect, it, vi } from 'vitest'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { serializePreset } from '@dsh-soulmojito/format'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { createHarness } from './tavern-harness.js'
import type { Harness } from './tavern-harness.js'
import { createTavernTools } from '../src/tavern/tools.js'
import { scriptBlockForTurn, shouldAdvance } from '../src/tavern/script-play.js'
import { selectMemories } from '../src/tavern/memory-hybrid.js'
import { parseCandidates } from '../src/tavern/candidates.js'
import { decodeTavernState } from '../src/tavern/state.js'
import { detectCanonConflicts, parseWriterOutput, searchNovelBody, searchNovelLibrary } from '../src/tavern/novel.js'
import { ensureDir } from '../src/tavern/store.js'
import { storeWorkbenchPlan } from '../src/tavern/workbench.js'

const CHARACTER = 'Fixture Hero'
const ENCODER = new TextEncoder()

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: CHARACTER,
    description: 'A synthetic hero.',
    personality: 'Steady.',
    scenario: 'A quiet room.',
    first_mes: 'Hello.',
    mes_example: '<START>',
    creator: 'fixture',
    tags: [],
    alternate_greetings: [],
  },
}

const setup = async (): Promise<{ readonly harness: Harness; readonly chatId: string }> => {
  const harness = await createHarness()
  await harness.rpc('character.import', { bytes: ENCODER.encode(JSON.stringify(CARD)) })
  await harness.rpc('preset.import', {
    name: DEFAULT_PRESET_NAME,
    json: serializePreset(createDefaultPreset()),
  })
  const chat = await harness.rpc('chat.create', {
    character: CHARACTER,
    greetingIndex: 0,
    preset: DEFAULT_PRESET_NAME,
    worlds: [],
  })
  return { harness, chatId: chat.chatId }
}

const executeTool = async (
  tools: readonly AgentTool<object>[],
  name: string,
  args: Readonly<Record<string, unknown>>
): Promise<string> => {
  const tool = tools.find((candidate) => candidate.name === name)
  if (tool === undefined) {
    throw new Error(`missing tool ${name}`)
  }
  const result = await tool.execute('call-test', args, undefined, undefined)
  const first = result.content[0]
  return first !== undefined && first.type === 'text' ? first.text : ''
}

describe('P0 previews, candidates and settings', () => {
  it('previews a reply without storing a floor', async () => {
    const { harness, chatId } = await setup()
    const before = await harness.rpc('chat.read', { character: CHARACTER, chatId })
    const preview = await harness.rpc('chat.preview', {
      character: CHARACTER,
      chatId,
      provider: { kind: 'faux', scenario: 'chat' },
      maxContextTokens: 8192,
      maxResponseTokens: 256,
      text: 'A line that should not be stored.',
    })
    expect(preview.text).toContain('Hello from faux chat.')
    const after = await harness.rpc('chat.read', { character: CHARACTER, chatId })
    expect(after.messages).toHaveLength(before.messages.length)
    expect(after.messages.some((message) => message.text.includes('should not be stored'))).toBe(false)
  })

  it('parses tolerant candidate arrays', () => {
    expect(parseCandidates('```json\n[{"kind":"scene","text":"Night falls."},"Open the door."]\n```')).toEqual([
      { kind: 'scene', text: 'Night falls.' },
      { kind: 'action', text: 'Open the door.' },
    ])
    expect(() => parseCandidates('no array here')).toThrow('JSON array')
  })

  it('decodes compaction and embedding settings and rejects a bad ratio', () => {
    const state = decodeTavernState(
      ENCODER.encode(
        JSON.stringify({
          compaction: { usageThresholdRatio: 0.5, keepRecent: 4, maxTokens: 128 },
          memoryEmbedding: { enabled: true, model: 'embed-small' },
        })
      )
    )
    expect(state.compaction).toEqual({ usageThresholdRatio: 0.5, keepRecent: 4, maxTokens: 128 })
    expect(state.memoryEmbedding).toEqual({ enabled: true, model: 'embed-small' })
    expect(() =>
      decodeTavernState(
        ENCODER.encode(JSON.stringify({ compaction: { usageThresholdRatio: 2 } }))
      )
    ).toThrow('compaction.usageThresholdRatio')
  })
})

describe('P1 script play and workbench', () => {
  it('chunks, binds, advances and injects a script segment', async () => {
    const { harness, chatId } = await setup()
    const text = `${'A'.repeat(1200)}\n\n${'B'.repeat(1200)}`
    const imported = await harness.rpc('scriptPlay.import', {
      name: 'Fixture Script',
      text,
      bytes: null,
      format: 'txt',
    })
    expect(imported.chunkCount).toBe(2)
    await harness.rpc('scriptPlay.bind', { character: CHARACTER, scriptName: 'Fixture Script' })
    const bound = await harness.rpc('scriptPlay.list', null)
    expect(bound.bindings[CHARACTER]).toBe('Fixture Script')

    const tools = createTavernTools(harness.context, CHARACTER, chatId, CHARACTER)
    const advanced = await executeTool(tools, 'tavern_script_advance', { note: 'covered' })
    expect(JSON.parse(advanced)).toMatchObject({ found: true, chunkIndex: 1, done: false })
    const atEnd = await executeTool(tools, 'tavern_script_advance', {})
    expect(JSON.parse(atEnd)).toMatchObject({ found: true, chunkIndex: 1, done: true })
    const progress = await harness.rpc('scriptPlay.progress', { character: CHARACTER, chatId })
    expect(progress).toMatchObject({ scriptName: 'Fixture Script', chunkIndex: 1, chunkCount: 2 })

    const block = await scriptBlockForTurn({
      ctx: harness.context,
      character: CHARACTER,
      cardCharacter: CHARACTER,
      chatId,
      messages: [],
    })
    expect(block).toContain('Current segment 2/2:')
    expect(shouldAdvance('The dragon guards the gate.', ['A dragon guards the gate.'])).toBe(true)
    expect(shouldAdvance('The dragon guards the gate.', ['Nothing relevant.'])).toBe(false)
  })

  it('applies a stored workbench plan and lists the card', async () => {
    const { harness } = await setup()
    await ensureDir(harness.context.fs, 'dsc/workbench')
    await harness.context.writer.write(
      'dsc/workbench/plans.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          plans: [
            {
              id: 'plan-1',
              asset: 'character',
              action: 'update',
              character: CHARACTER,
              name: CHARACTER,
              instructions: 'Make the hero steadier.',
              createdAt: new Date().toISOString(),
              fields: { personality: 'Unshakeable.' },
              changes: [{ field: 'personality', before: 'Steady.', after: 'Unshakeable.' }],
            },
          ],
        })
      )
    )
    const inventory = await harness.rpc('workbench.inventory', null)
    expect(inventory.characters.map((character) => character.name)).toContain(CHARACTER)
    const plans = await harness.rpc('workbench.plans', null)
    expect(plans).toHaveLength(1)
    const applied = await harness.rpc('workbench.apply', { id: 'plan-1' })
    expect(applied.name).toBe(CHARACTER)
    const card = await harness.rpc('character.read', { name: CHARACTER })
    expect(card.card.personality).toBe('Unshakeable.')
    expect(await harness.rpc('workbench.plans', null)).toHaveLength(0)
  })

  it('applies world-book and preset plans through the same approval gate', async () => {
    const { harness } = await setup()
    await ensureDir(harness.context.fs, 'dsc/workbench')
    await harness.context.writer.write(
      'dsc/workbench/plans.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          plans: [
            {
              id: 'world-plan',
              asset: 'world',
              action: 'create',
              character: null,
              name: 'Fixture World',
              instructions: 'Create a small world book.',
              createdAt: new Date().toISOString(),
              fields: {
                name: 'Fixture World',
                entries: [
                  {
                    key: ['gate'],
                    keysecondary: [],
                    content: 'The north gate is closed at dusk.',
                    comment: 'gate',
                    selective: false,
                    constant: false,
                  },
                ],
              },
              changes: [],
            },
            {
              id: 'preset-plan',
              asset: 'preset',
              action: 'create',
              character: null,
              name: 'Fixture Preset',
              instructions: 'Create a small preset.',
              createdAt: new Date().toISOString(),
              fields: {
                name: 'Fixture Preset',
                prompts: [
                  {
                    identifier: 'main',
                    name: 'Main',
                    role: 'system',
                    content: 'Stay in character.',
                    system_prompt: true,
                    marker: false,
                  },
                ],
                prompt_order: [
                  { character_id: 100000, order: [{ identifier: 'main', enabled: true }] },
                ],
              },
              changes: [],
            },
          ],
        })
      )
    )
    await harness.rpc('workbench.apply', { id: 'world-plan' })
    const world = await harness.rpc('world.read', { name: 'Fixture World' })
    expect(world.entries).toHaveLength(1)
    await harness.rpc('workbench.apply', { id: 'preset-plan' })
    const preset = await harness.rpc('preset.read', { name: 'Fixture Preset' })
    expect(preset.prompts.map((prompt) => prompt.identifier)).toContain('main')
  })

  it('falls back to lexical memory retrieval when embeddings are unavailable', async () => {
    const { harness } = await setup()
    const selection = await selectMemories({
      ctx: harness.context,
      character: CHARACTER,
      chatId: 'unused.jsonl',
      provider: { kind: 'faux', scenario: 'chat' },
      settings: { enabled: true, model: 'embed-small' },
      memories: [
        { id: '1', text: 'A dragon guards the north gate.', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: '2', text: 'The market sells apples.', createdAt: '2026-01-02T00:00:00.000Z' },
      ],
      query: 'dragon',
      limit: 1,
    })
    expect(selection.memories).toEqual(['A dragon guards the north gate.'])
    expect(selection.warning).toContain('OpenAI-compatible')
  })

  it('blends embeddings with lexical scores and writes the vector sidecar', async () => {
    const { harness, chatId } = await setup()
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{"input":[]}') as { input?: unknown }
      const inputs = Array.isArray(body.input) ? body.input.filter((entry): entry is string => typeof entry === 'string') : []
      return new Response(
        JSON.stringify({
          data: inputs.map((text) => ({
            embedding: text.includes('dragon') ? [1, 0] : [0, 1],
          })),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }
    const selection = await selectMemories({
      ctx: harness.context,
      character: CHARACTER,
      chatId,
      provider: {
        kind: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9999/v1',
        apiKey: 'test',
        model: 'test-model',
        temperature: 0.8,
        maxTokens: 256,
        reasoningEffort: 'off',
      },
      settings: { enabled: true, model: 'embed-small' },
      memories: [
        { id: '1', text: 'A dragon guards the north gate.', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: '2', text: 'The market sells apples.', createdAt: '2026-01-02T00:00:00.000Z' },
      ],
      query: 'dragon',
      limit: 1,
      fetchImpl,
    })
    expect(selection).toEqual({ memories: ['A dragon guards the north gate.'], warning: null })
    const sidecar = await harness.context.fs.readFile(
      `dsc/chats/${CHARACTER}/${chatId}.memories.vec.json`
    )
    expect(new TextDecoder().decode(sidecar)).toContain('embed-small')
  })

  it('writes card-scoped regex scripts into the card and the global table', async () => {
    const { harness } = await setup()
    const script = {
      id: 'fixture-regex-1',
      scriptName: 'Fixture Regex',
      findRegex: 'foo',
      replaceString: 'bar',
      trimStrings: [],
      placement: [1],
      disabled: false,
      markdownOnly: false,
      promptOnly: false,
      runOnEdit: false,
      substituteRegex: false,
      minDepth: null,
      maxDepth: null,
      extra: {},
    }
    const saved = await harness.rpc('regex.saveSource', {
      source: 'character',
      name: CHARACTER,
      scripts: [script],
    })
    expect(saved.map((entry) => entry.scriptName)).toEqual(['Fixture Regex'])
    const entries = await harness.rpc('regex.list', { character: CHARACTER })
    expect(entries.some((entry) => entry.script.scriptName === 'Fixture Regex')).toBe(true)
    const raw = await harness.rpc('character.raw', { name: CHARACTER })
    expect(JSON.stringify(raw.json)).toContain('Fixture Regex')
  })

  it('applies a card-to-MVU plan and seeds a new chat', async () => {
    const { harness } = await setup()
    await ensureDir(harness.context.fs, 'dsc/workbench')
    await harness.context.writer.write(
      'dsc/workbench/plans.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          plans: [
            {
              id: 'mvu-plan',
              asset: 'mvu',
              action: 'update',
              character: CHARACTER,
              name: CHARACTER,
              instructions: 'Convert the fixture card.',
              createdAt: new Date().toISOString(),
              fields: {
                statusTemplate: '<%= status.hp %>·<%= getvar("stat_data.hp") %>',
                initialVariables: {
                  stat_data: { hp: 10 },
                  $schema: { stat_data: { hp: 0 } },
                },
              },
              changes: [],
            },
          ],
        })
      )
    )
    await harness.rpc('workbench.apply', { id: 'mvu-plan' })
    const raw = await harness.rpc('character.raw', { name: CHARACTER })
    expect(JSON.stringify(raw.json)).toContain('<%= status.hp %>')
    expect(JSON.stringify(raw.json)).toContain('"initialVariables"')
    const chat = await harness.rpc('chat.create', {
      character: CHARACTER,
      greetingIndex: 0,
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
    })
    expect(chat.variables).toEqual({
      stat_data: { hp: 10 },
      $schema: { stat_data: { hp: 0 } },
    })
    const status = await harness.rpc('chat.status', { character: CHARACTER, chatId: chat.chatId })
    expect(status).toEqual({ html: '10·10', error: null })
  })

  it('refuses to apply a stored MVU plan whose status template cannot render', async () => {
    const { harness } = await setup()
    await ensureDir(harness.context.fs, 'dsc/workbench')
    await harness.context.writer.write(
      'dsc/workbench/plans.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          plans: [
            {
              id: 'broken-mvu-plan',
              asset: 'mvu',
              action: 'update',
              character: CHARACTER,
              name: CHARACTER,
              instructions: 'Convert the fixture card.',
              createdAt: new Date().toISOString(),
              fields: {
                statusTemplate: '<%= current.hp %>',
                initialVariables: { stat_data: { hp: 10 } },
              },
              changes: [],
            },
          ],
        })
      )
    )
    await expect(harness.rpc('workbench.apply', { id: 'broken-mvu-plan' })).rejects.toThrow(
      'current is not defined'
    )
    const raw = await harness.rpc('character.raw', { name: CHARACTER })
    expect(JSON.stringify(raw.json)).not.toContain('current.hp')
    const plans = await harness.rpc('workbench.plans', null)
    expect(plans.map((plan) => plan.id)).toEqual(['broken-mvu-plan'])
  })

  it('stores an MVU plan whose status template renders from initial variables', async () => {
    const { harness } = await setup()
    const plan = await storeWorkbenchPlan(harness.context, 'mvu', CHARACTER, 'Convert the fixture card.', {
      statusTemplate: '<% const current = getvar("stat_data") || {}; %><%= current.hp %>',
      initialVariables: { stat_data: { hp: 10 } },
    })
    expect(plan.fields.statusTemplate).toContain('const current')
    expect((await harness.rpc('workbench.plans', null)).map((entry) => entry.id)).toEqual([plan.id])
  })

  it('renders status templates over top-level chat variables', async () => {
    const { harness } = await setup()
    const plan = await storeWorkbenchPlan(harness.context, 'mvu', CHARACTER, 'Convert the fixture card.', {
      statusTemplate:
        '<%= status.hp %>|<%= current.place %>|<%= 阶段.天数 %>|<%= 指令.当前 %>|<%= variables.current.place %>',
      initialVariables: {
        status: { hp: 80 },
        current: { place: 'Lobby' },
        阶段: { 天数: 1 },
        指令: { 当前: 'Standby' },
      },
    })
    await harness.rpc('workbench.apply', { id: plan.id })
    const chat = await harness.rpc('chat.create', {
      character: CHARACTER,
      greetingIndex: 0,
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
    })
    const status = await harness.rpc('chat.status', { character: CHARACTER, chatId: chat.chatId })
    expect(status).toEqual({ html: '80|Lobby|1|Standby|Lobby', error: null })
  })

  it('rejects an MVU plan whose status template references an undeclared name', async () => {
    const { harness } = await setup()
    await expect(
      storeWorkbenchPlan(harness.context, 'mvu', CHARACTER, 'Convert the fixture card.', {
        statusTemplate: '<%= current.hp %>',
        initialVariables: { stat_data: { hp: 10 } },
      })
    ).rejects.toThrow('current is not defined')
    expect(await harness.rpc('workbench.plans', null)).toEqual([])
  })

  it('runs and persists a native workbench Agent conversation', async () => {
    const { harness } = await setup()
    const result = await harness.rpc('workbench.native.run', {
      provider: { kind: 'faux', scenario: 'chat' },
      prompt: 'Inspect the fixture card.',
      maxResponseTokens: 128,
    })
    expect(result.messages).toHaveLength(2)
    expect(result.messages[0]?.role).toBe('user')
    expect(result.messages[1]?.role).toBe('assistant')
    expect(result.messages[1]?.text).toContain('Hello from faux chat.')
    const state = await harness.rpc('workbench.native.state', null)
    expect(state.messages).toHaveLength(2)
    await harness.rpc('workbench.native.reset', null)
    expect((await harness.rpc('workbench.native.state', null)).messages).toHaveLength(0)
  })
})

describe('AgentNovel scheduler', () => {
  it('parses writer-subagent JSON and rejects malformed output', () => {
    expect(parseWriterOutput('```json\n{"paragraphs":["A","B"]}\n```')).toEqual(['A', 'B'])
    expect(() => parseWriterOutput('{"paragraphs":[]}')).toThrow('no non-empty paragraphs')
    expect(() => parseWriterOutput('plain prose')).toThrow('JSON object')
  })

  it('searches committed prose for writer retrieval', () => {
    const entries = [
      { commitId: 'c1', sceneId: 's1', paragraphIndex: 0, text: 'The dragon guards the north gate.' },
      { commitId: 'c1', sceneId: 's1', paragraphIndex: 1, text: 'The market sells apples.' },
      { commitId: 'c2', sceneId: 's2', paragraphIndex: 0, text: 'A dragon sleeps in the hall.' },
    ]
    expect(searchNovelBody(entries, 'dragon gate', 5).map((entry) => entry.text)).toEqual([
      'The dragon guards the north gate.',
      'A dragon sleeps in the hall.',
    ])
    expect(searchNovelBody(entries, 'missing', 5)).toEqual([])
  })

  it('searches across novels for shared resources', () => {
    const entries = [
      { novelId: 'a', title: 'North', kind: 'body' as const, sceneId: 's1', commitId: 'c1', text: 'The north gate is closed.' },
      { novelId: 'b', title: 'South', kind: 'outline' as const, sceneId: 's2', commitId: null, text: 'A gate opens at dawn.' },
      { novelId: 'c', title: 'Market', kind: 'body' as const, sceneId: 's3', commitId: 'c3', text: 'Apples for sale.' },
    ]
    expect(searchNovelLibrary(entries, 'gate', 5).map((entry) => entry.novelId)).toEqual(['a', 'b'])
    expect(searchNovelLibrary(entries, 'missing', 5)).toEqual([])
  })

  it('detects deterministic canon conflicts', () => {
    expect(
      detectCanonConflicts('The north gate is closed.', [
        { entryId: 'c1', text: 'The north gate is open.', sourceNovelId: 'a', sourceTitle: 'A' },
        { entryId: 'c2', text: 'The market sells apples.', sourceNovelId: 'b', sourceTitle: 'B' },
      ]).map((conflict) => conflict.entryId)
    ).toEqual(['c1'])
    expect(
      detectCanonConflicts('The gate has 3 guards.', [
        { entryId: 'c3', text: 'The gate has 5 guards.', sourceNovelId: 'a', sourceTitle: 'A' },
      ])
    ).toHaveLength(1)
  })

  it('extracts a pending canon proposal with conflicts and applies selected facts', async () => {
    const { harness } = await setup()
    const now = new Date().toISOString()
    await ensureDir(harness.context.fs, 'dsc/novels/canon-novel')
    await harness.context.writer.write(
      'dsc/novels/canon-novel/novel.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          id: 'canon-novel',
          title: 'Canon Fixture',
          premise: 'A gate story.',
          style: '',
          status: 'writing',
          createdAt: now,
          updatedAt: now,
          outline: { story: 'A gate story.', chapters: [] },
          commits: [
            {
              commitId: 'commit-1',
              chapterId: 'ch1',
              sceneId: 'ch1-s1',
              paragraphs: ['The north gate is closed.'],
              committedAt: now,
              model: null,
            },
          ],
          sourceText: '',
          pendingRevision: null,
          units: [],
          run: { status: 'idle', currentUnitId: null, error: null, startedAt: null, updatedAt: now },
          claimToken: null,
          claims: {},
          canon: [
            {
              id: 'canon-1',
              text: 'The north gate is open.',
              sourceNovelId: 'canon-novel',
              sourceTitle: 'Canon Fixture',
              createdAt: now,
            },
          ],
          pendingCanon: null,
          writerConcurrency: 2,
        })
      )
    )
    const extracted = await harness.rpc('novel.canonExtract', {
      id: 'canon-novel',
      provider: { kind: 'faux', scenario: 'canon' },
      maxResponseTokens: 256,
    })
    expect(extracted.pendingCanon?.facts[0]?.text).toBe('The north gate is closed.')
    expect(extracted.pendingCanon?.facts[0]?.conflicts).toHaveLength(1)
    const factId = extracted.pendingCanon?.facts[0]?.id ?? ''
    const applied = await harness.rpc('novel.canonApply', { id: 'canon-novel', factIds: [factId] })
    expect(applied.pendingCanon).toBeNull()
    expect(applied.canon.map((entry) => entry.text)).toContain('The north gate is closed.')
  })

  it('merges cross-novel canon idempotently and stores writer concurrency', async () => {
    const { harness } = await setup()
    const now = new Date().toISOString()
    const makeNovel = (id: string, title: string, story: string): Record<string, unknown> => ({
      version: 1,
      id,
      title,
      premise: story,
      style: '',
      status: 'writing',
      createdAt: now,
      updatedAt: now,
      outline: { story, chapters: [] },
      commits: [],
      sourceText: '',
      pendingRevision: null,
      units: [],
      run: { status: 'idle', currentUnitId: null, error: null, startedAt: null, updatedAt: now },
      claimToken: null,
      claims: {},
      canon: [],
      writerConcurrency: 2,
    })
    await ensureDir(harness.context.fs, 'dsc/novels/target')
    await ensureDir(harness.context.fs, 'dsc/novels/source')
    await harness.context.writer.write(
      'dsc/novels/target/novel.json',
      ENCODER.encode(JSON.stringify(makeNovel('target', 'Target', 'Target story.')))
    )
    await harness.context.writer.write(
      'dsc/novels/source/novel.json',
      ENCODER.encode(JSON.stringify(makeNovel('source', 'Source', 'The north gate is closed.')))
    )
    const merged = await harness.rpc('novel.canonMerge', { id: 'target', sourceId: 'source' })
    expect(merged.canon.map((entry) => entry.text)).toContain('The north gate is closed.')
    const mergedAgain = await harness.rpc('novel.canonMerge', { id: 'target', sourceId: 'source' })
    expect(mergedAgain.canon).toHaveLength(merged.canon.length)
    const source = await harness.rpc('novel.read', { id: 'source' })
    expect(source.canon).toEqual([])
    const removed = await harness.rpc('novel.canonRemove', {
      id: 'target',
      entryId: merged.canon[0]?.id ?? '',
    })
    expect(removed.canon).toHaveLength(merged.canon.length - 1)
    expect((await harness.rpc('novel.setConcurrency', { id: 'target', concurrency: 3 })).writerConcurrency).toBe(3)
    await expect(
      harness.rpc('novel.setConcurrency', { id: 'target', concurrency: 9 })
    ).rejects.toThrow('concurrency must be an integer')
  })

  it('commits every prepared unit in the background and reaches completed', async () => {
    const { harness } = await setup()
    const now = new Date().toISOString()
    const outline = {
      story: 'A traveller reaches the quiet town.',
      chapters: [
        {
          chapterId: 'ch1',
          order: 1,
          title: 'Arrival',
          purpose: 'Open the mystery.',
          scenes: [
            {
              sceneId: 'ch1-s1',
              goal: 'The traveller enters the inn.',
              participants: ['Traveller'],
              timeLocation: 'Dusk, the inn',
              conflict: 'No one meets their eye.',
              expectedChange: 'A first clue appears.',
            },
            {
              sceneId: 'ch1-s2',
              goal: 'The traveller finds the locked room.',
              participants: ['Traveller'],
              timeLocation: 'Night, upstairs',
              conflict: 'The key is missing.',
              expectedChange: 'The mystery deepens.',
            },
          ],
        },
      ],
    }
    await ensureDir(harness.context.fs, 'dsc/novels/fixture-novel')
    await harness.context.writer.write(
      'dsc/novels/fixture-novel/novel.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          id: 'fixture-novel',
          title: 'Scheduler Fixture',
          premise: 'A traveller reaches the quiet town.',
          style: '',
          status: 'writing',
          createdAt: now,
          updatedAt: now,
          outline,
          commits: [],
          sourceText: '',
          pendingRevision: null,
        })
      )
    )
    const scheduled = await harness.rpc('novel.schedule', {
      id: 'fixture-novel',
      provider: { kind: 'faux', scenario: 'novel' },
      maxResponseTokens: 128,
    })
    expect(scheduled.units).toHaveLength(2)
    expect(scheduled.run.status).toBe('running')
    let detail = scheduled
    await vi.waitFor(
      async () => {
        detail = await harness.rpc('novel.read', { id: 'fixture-novel' })
        expect(detail.run.status).toBe('completed')
      },
      { timeout: 2_000, interval: 10 }
    )
    expect(detail.run.status).toBe('completed')
    expect(detail.units.every((unit) => unit.state === 'completed')).toBe(true)
    expect(detail.commits).toHaveLength(2)
  })

  it('recovers an interrupted run and resumes it from the claimed unit', async () => {
    const { harness } = await setup()
    const now = new Date().toISOString()
    const outline = {
      story: 'A short fixture.',
      chapters: [
        {
          chapterId: 'ch1',
          order: 1,
          title: 'One',
          purpose: 'Finish quickly.',
          scenes: [
            {
              sceneId: 'ch1-s1',
              goal: 'The fixture ends.',
              participants: [],
              timeLocation: 'Now',
              conflict: 'None',
              expectedChange: 'Completion.',
            },
          ],
        },
      ],
    }
    await ensureDir(harness.context.fs, 'dsc/novels/interrupted-novel')
    await harness.context.writer.write(
      'dsc/novels/interrupted-novel/novel.json',
      ENCODER.encode(
        JSON.stringify({
          version: 1,
          id: 'interrupted-novel',
          title: 'Interrupted Fixture',
          premise: 'A short fixture.',
          style: '',
          status: 'writing',
          createdAt: now,
          updatedAt: now,
          outline,
          commits: [],
          units: [
            {
              unitId: 'ch1-s1',
              chapterId: 'ch1',
              sceneId: 'ch1-s1',
              goal: 'The fixture ends.',
              state: 'claimed',
              attempts: 1,
              lastError: null,
            },
          ],
          run: { status: 'running', currentUnitId: 'ch1-s1', error: null, startedAt: now, updatedAt: now },
          sourceText: '',
          pendingRevision: null,
        })
      )
    )
    const recovered = await harness.rpc('novel.read', { id: 'interrupted-novel' })
    expect(recovered.run.status).toBe('paused')
    expect(recovered.units[0]?.state).toBe('prepared')
    const resumed = await harness.rpc('novel.resume', {
      id: 'interrupted-novel',
      provider: { kind: 'faux', scenario: 'novel' },
      maxResponseTokens: 128,
    })
    expect(resumed.run.status).toBe('running')
    await vi.waitFor(
      async () => {
        const detail = await harness.rpc('novel.read', { id: 'interrupted-novel' })
        expect(detail.run.status).toBe('completed')
      },
      { timeout: 2_000, interval: 10 }
    )
  })
})