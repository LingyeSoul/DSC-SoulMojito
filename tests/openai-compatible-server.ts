import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

const HOST = '127.0.0.1'
const PORT = 8791
const FALLBACK_MODEL = 'test-model'
const MAX_BODY_BYTES = 1_048_576
const STEP_DELAY_MS = 8

type JsonRecord = Record<string, unknown>

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': [
    'authorization',
    'content-type',
    'x-stainless-arch',
    'x-stainless-custom-poll-interval',
    'x-stainless-helper-method',
    'x-stainless-lang',
    'x-stainless-os',
    'x-stainless-package-version',
    'x-stainless-poll-helper',
    'x-stainless-retry-count',
    'x-stainless-runtime',
    'x-stainless-runtime-version',
    'x-stainless-timeout',
  ].join(', '),
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

const SSE_HEADERS: Record<string, string> = {
  ...CORS_HEADERS,
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
}

const asRecord = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null

const sleep = (ms: number): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, ms)
  return promise
}

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buffer.byteLength
    if (size > MAX_BODY_BYTES) {
      throw new Error('body too large')
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const sendJson = (res: ServerResponse, statusCode: number, payload: JsonRecord): void => {
  if (res.headersSent || res.writableEnded) {
    return
  }
  res.writeHead(statusCode, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(payload))
}

const errorPayload = (message: string, param: string | null): JsonRecord => ({
  error: {
    message,
    type: 'invalid_request_error',
    param,
    code: null,
  },
})

const hasToolResult = (messages: unknown): boolean =>
  Array.isArray(messages) &&
  messages.some((message) => asRecord(message)?.role === 'tool')

const completionChunk = (
  id: string,
  created: number,
  model: string,
  delta: JsonRecord,
  finishReason: 'stop' | 'tool_calls' | null,
  usage?: JsonRecord
): JsonRecord => ({
  id,
  object: 'chat.completion.chunk',
  created,
  model,
  choices: [{ index: 0, delta, finish_reason: finishReason }],
  ...(usage === undefined ? {} : { usage }),
})

const emitSse = async (res: ServerResponse, payload: JsonRecord | '[DONE]'): Promise<boolean> => {
  if (res.destroyed || res.writableEnded) {
    return false
  }
  res.write(`data: ${payload === '[DONE]' ? '[DONE]' : JSON.stringify(payload)}\n\n`)
  await sleep(STEP_DELAY_MS)
  return !res.destroyed
}

const splitArguments = (args: string): string[] => {
  if (args.length < 2) {
    return [args]
  }
  const pivot = Math.ceil(args.length / 2)
  return [args.slice(0, pivot), args.slice(pivot)]
}

interface ScriptedToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: string
}

const WORKBENCH_TOOL_CALLS: readonly ScriptedToolCall[] = [
  {
    id: 'call_workbench_propose',
    name: 'workbench_propose',
    arguments:
      '{"asset":"character","character":"Structured Bard","instructions":"Make the personality calmer under pressure.","fields":{"personality":"Calmer under pressure."}}',
  },
]

const TOOL_CALLS: readonly ScriptedToolCall[] = [
  {
    id: 'call_store_write',
    name: 'store_write',
    arguments: '{"path":"agent/openai.txt","text":"hello from openai-compatible"}',
  },
  {
    id: 'call_store_read',
    name: 'store_read',
    arguments: '{"path":"agent/openai.txt"}',
  },
  {
    id: 'call_store_hash',
    name: 'store_hash',
    arguments: '{"text":"hello from openai-compatible"}',
  },
]

const streamToolCallTurn = async (
  res: ServerResponse,
  id: string,
  created: number,
  model: string,
  calls: readonly ScriptedToolCall[]
): Promise<void> => {
  const announced = await emitSse(
    res,
    completionChunk(
      id,
      created,
      model,
      {
        role: 'assistant',
        content: null,
        tool_calls: calls.map((call, index) => ({
          index,
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: '' },
        })),
      },
      null
    )
  )
  if (!announced) {
    return
  }

  for (const [index, call] of calls.entries()) {
    for (const fragment of splitArguments(call.arguments)) {
      const sent = await emitSse(
        res,
        completionChunk(
          id,
          created,
          model,
          { tool_calls: [{ index, function: { arguments: fragment } }] },
          null
        )
      )
      if (!sent) {
        return
      }
    }
  }

  const finished = await emitSse(
    res,
    completionChunk(id, created, model, {}, 'tool_calls')
  )
  if (!finished) {
    return
  }
  await emitSse(res, '[DONE]')
}

const streamTextTurn = async (
  res: ServerResponse,
  id: string,
  created: number,
  model: string,
  deltas: readonly string[]
): Promise<void> => {
  for (const content of deltas) {
    const sent = await emitSse(
      res,
      completionChunk(id, created, model, { role: 'assistant', content }, null)
    )
    if (!sent) {
      return
    }
  }

  // The final chunk reports usage the way OpenAI does: cached prompt tokens are a detail of prompt_tokens.
  const usage = {
    prompt_tokens: 1024,
    completion_tokens: 32,
    total_tokens: 1056,
    prompt_tokens_details: { cached_tokens: 896 },
  }
  const finished = await emitSse(res, completionChunk(id, created, model, {}, 'stop', usage))
  if (!finished) {
    return
  }
  await emitSse(res, '[DONE]')
}

const systemTextOf = (body: JsonRecord): string => {
  const messages = Array.isArray(body.messages) ? body.messages : []
  return messages
    .flatMap((message) => {
      const record = asRecord(message)
      return record?.role === 'system' && typeof record.content === 'string' ? [record.content] : []
    })
    .join('\n')
}

/** Test fixtures for the structured features; normal chat keeps the fixed reply. */
const scriptedTextOf = (body: JsonRecord): readonly string[] => {
  const system = systemTextOf(body)
  if (system.includes('writer subagent of an AgentNovel project')) {
    return [JSON.stringify({ paragraphs: ['The writer subagent advances the scene.'] })]
  }
  if (system.includes('You extract durable canon facts')) {
    return [
      JSON.stringify({
        facts: [
          { text: 'A traveller never reaches the quiet town.', sources: ['commit#0'] },
          { text: 'The inn stands at the crossroads.', sources: ['commit#0'] },
        ],
      }),
    ]
  }
  if (system.includes('You propose candidate inputs')) {
    return ['[{"kind":"action","text":"Ask about the road."},{"kind":"scene","text":"The door opens."}]']
  }
  if (system.includes('You are a novel planner')) {
    const firstScene = {
      goal: 'The traveller reaches the inn.',
      participants: ['Traveller'],
      timeLocation: 'Dusk, the inn',
      conflict: 'No one will meet their eye.',
      expectedChange: 'A first clue appears.',
    }
    const scenes = system.includes('Imported Continuation')
      ? [
          firstScene,
          {
            goal: 'The traveller finds the locked room.',
            participants: ['Traveller'],
            timeLocation: 'Night, upstairs',
            conflict: 'The key is missing.',
            expectedChange: 'The mystery deepens.',
          },
        ]
      : [firstScene]
    return [
      JSON.stringify({
        story: 'A traveller follows a rumour to a quiet town.',
        chapters: [
          {
            title: 'Arrival',
            purpose: 'Open the mystery.',
            scenes,
          },
        ],
      }),
    ]
  }
  if (system.includes('convert a SillyTavern character card to the MVU pattern')) {
    return [
      JSON.stringify({
        statusTemplate: '<%= getvar("stat_data").hp %>',
        initialVariables: { stat_data: { hp: 10 }, $schema: { stat_data: { hp: 0 } } },
      }),
    ]
  }
  if (system.includes('You are the SoulMojito card workbench')) {
    return ['{"personality":"Calmer under pressure."}']
  }
  return ['OpenAI 兼容链路 ', '验证通过']
}

const toolNamesOf = (body: JsonRecord): readonly string[] =>
  Array.isArray(body.tools)
    ? body.tools.flatMap((tool) => {
        const record = asRecord(tool)
        return record !== null && typeof record.function === 'object' && record.function !== null
          ? [(record.function as Record<string, unknown>).name].filter(
              (name): name is string => typeof name === 'string'
            )
          : []
      })
    : []

/** Novel author tools: claim first, then commit with the returned token. */
const novelToolCallsOf = (body: JsonRecord): readonly ScriptedToolCall[] | null => {
  if (!toolNamesOf(body).includes('novel_body_commit')) {
    return null
  }
  const text = JSON.stringify(body).replace(/\\"/g, '"')
  if (text.includes('"committed":true')) {
    return null
  }
  if (text.includes('Novel: Imported Continuation')) {
    if (text.includes('"committed":')) {
      return null
    }
    return [{ id: 'call_novel_batch', name: 'novel_writer_batch', arguments: '{"count":2}' }]
  }
  const unitId = /"unitId":"([^"]+)"/.exec(text)?.[1]
  const token = /"executionToken":"([^"]+)"/.exec(text)?.[1]
  if (unitId !== undefined && token !== undefined) {
    const paragraphsRaw = /"paragraphs":(\[[^\]]*\])/s.exec(text)?.[1]
    if (paragraphsRaw !== undefined) {
      let paragraphs: string[] = []
      try {
        const parsed: unknown = JSON.parse(paragraphsRaw)
        paragraphs = Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
      } catch {
        paragraphs = []
      }
      if (paragraphs.length > 0) {
        return [
          {
            id: 'call_novel_commit',
            name: 'novel_body_commit',
            arguments: JSON.stringify({ unitId, executionToken: token, paragraphs }),
          },
        ]
      }
    }
    return [{ id: 'call_novel_writer', name: 'novel_writer_delegate', arguments: '{"mode":"commit"}' }]
  }
  return [{ id: 'call_novel_claim', name: 'novel_unit_claim', arguments: '{}' }]
}

const handleCompletions = async (
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> => {
  let raw: string
  try {
    raw = await readBody(req)
  } catch (error) {
    const tooLarge = error instanceof Error && error.message === 'body too large'
    sendJson(
      res,
      tooLarge ? 413 : 400,
      errorPayload(tooLarge ? 'Request body too large' : 'Unable to read request body', null)
    )
    return
  }

  let body: JsonRecord | null
  try {
    body = asRecord(JSON.parse(raw))
  } catch {
    body = null
  }

  if (body === null) {
    sendJson(res, 400, errorPayload('Request body must be a JSON object', null))
    return
  }

  if (body.stream !== true) {
    sendJson(res, 400, errorPayload('Only stream=true is supported', 'stream'))
    return
  }

  const model =
    typeof body.model === 'string' && body.model.length > 0 ? body.model : FALLBACK_MODEL
  const id = `chatcmpl-${randomUUID()}`
  const created = Math.floor(Date.now() / 1000)

  res.writeHead(200, SSE_HEADERS)
  res.flushHeaders()

  const system = systemTextOf(body)
  if (system.includes('delegated writer of an AgentNovel project')) {
    if (hasToolResult(body.messages)) {
      await streamTextTurn(res, id, created, model, ['Writer committed.'])
    } else {
      const unitId = /Delegated unit: ([^.\s]+)/.exec(system)?.[1] ?? 'ch1-s1'
      await streamToolCallTurn(res, id, created, model, [
        {
          id: 'call_writer_commit',
          name: 'novel_body_commit',
          arguments: JSON.stringify({
            unitId,
            paragraphs: ['The writer subagent advances the scene.'],
          }),
        },
      ])
    }
    if (!res.destroyed && !res.writableEnded) {
      res.end()
    }
    return
  }

  const hasTools = Array.isArray(body.tools) && body.tools.length > 0
  if (hasTools) {
    const novelCalls = novelToolCallsOf(body)
    if (novelCalls !== null) {
      await streamToolCallTurn(res, id, created, model, novelCalls)
    } else if (hasToolResult(body.messages)) {
      await streamTextTurn(res, id, created, model, scriptedTextOf(body))
    } else {
      await streamToolCallTurn(
        res,
        id,
        created,
        model,
        toolNamesOf(body).includes('workbench_propose') ? WORKBENCH_TOOL_CALLS : TOOL_CALLS
      )
    }
  } else {
    await streamTextTurn(res, id, created, model, scriptedTextOf(body))
  }

  if (!res.destroyed && !res.writableEnded) {
    res.end()
  }
}

const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
  res.on('error', () => {
    // A client may abort mid-stream; the socket error is expected and recoverable.
  })
  try {
    const pathname = new URL(req.url ?? '/', `http://${HOST}:${PORT}`).pathname

    if (req.method === 'OPTIONS') {
      const requestedHeaders = req.headers['access-control-request-headers']
      res.writeHead(204, {
        ...CORS_HEADERS,
        ...(typeof requestedHeaders === 'string'
          ? { 'Access-Control-Allow-Headers': requestedHeaders }
          : {}),
      })
      res.end()
      return
    }

    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      })
      res.end('ok')
      return
    }

    if (req.method === 'POST' && pathname === '/v1/chat/completions') {
      await handleCompletions(req, res)
      return
    }

    sendJson(res, 404, errorPayload(`No route for ${req.method} ${pathname}`, null))
  } catch (error) {
    sendJson(res, 500, errorPayload('Internal server error', null))
    if (!res.destroyed && !res.writableEnded) {
      res.end()
    }
    console.error('[openai-compatible-server] request failed:', error instanceof Error ? error.message : 'unknown error')
  }
}

const server = createServer((req, res) => {
  void handleRequest(req, res)
})

server.on('error', (error) => {
  console.error('[openai-compatible-server] server error:', error.message)
  process.exitCode = 1
})

server.listen(PORT, HOST, () => {
  console.log(`[openai-compatible-server] listening on http://${HOST}:${PORT}`)
})

const shutdown = (): void => {
  server.close(() => {
    process.exit(0)
  })
  setTimeout(() => {
    process.exit(0)
  }, 2_000).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)