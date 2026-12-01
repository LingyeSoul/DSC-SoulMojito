import { afterEach, describe, expect, it } from 'vitest'
import { renderTemplate, renderSandboxedTemplate, setTemplateSandboxTransport } from '../src/template/runtime.js'
import type { TemplateSandboxPayload } from '../src/template/runtime.js'
import { compileTemplateBody } from '../src/template/syntax.js'
import { buildTemplateEvaluatorScript, templateEvaluatorSource } from '../src/template/evaluator.js'

afterEach(() => {
  setTemplateSandboxTransport(null)
})

describe('browser EJS template', () => {
  it('renders escaped/raw expressions and async values', async () => {
    const text = await renderTemplate(
      '<p><%= name %></p><%- raw %><%= await value() %>',
      { name: '<Hero>', raw: '<b>ok</b>', value: async () => 'now' },
      { where: 'test' }
    )
    expect(text).toBe('<p>&lt;Hero&gt;</p><b>ok</b>now')
  })

  it('supports script blocks and comments across tags', async () => {
    const body = compileTemplateBody('<% if (ok) { %>yes<% } %><%# hidden %>')
    expect(body).toContain('if (ok)')
    const text = await renderTemplate(
      '<% if (ok) { %>yes<% } else { %>no<% } %><%# hidden %>',
      { ok: false },
      { where: 'branch' }
    )
    expect(text).toBe('no')
  })

  it('leaves protected blocks literal', async () => {
    const text = await renderTemplate(
      '<#escape-ejs><%= name %><#/escape-ejs>',
      { name: 'ignored' },
      { where: 'protected' }
    )
    expect(text).toContain('<%= name %>')
  })

  it('emits a syntactically valid iframe evaluator script', () => {
    expect(() => new Function(buildTemplateEvaluatorScript('token-1'))).not.toThrow()
    expect(buildTemplateEvaluatorScript('token-1')).toContain('soulmojito:ejs-result')
  })

  it('evaluates a compiled body and returns writes from the shared evaluator', async () => {
    const evaluate = new Function(`return ${templateEvaluatorSource}`)() as (
      data: unknown,
      reply: (result: {
        readonly ok: boolean
        readonly text: string
        readonly writes: readonly unknown[]
        readonly error: string
      }) => void
    ) => void
    const { promise, resolve } = Promise.withResolvers<{
      readonly ok: boolean
      readonly text: string
      readonly writes: readonly unknown[]
      readonly error: string
    }>()
    evaluate(
      {
        body: compileTemplateBody('<%= char %>-<%= await setvar("mood", "calm") %>'),
        values: { char: 'Hero' },
        variables: {},
        globalVariables: {},
        worlds: [],
        presets: [],
        character: null,
        characterName: 'Hero',
        allowWrites: true,
        where: 'test',
      },
      resolve
    )
    await expect(promise).resolves.toEqual({
      ok: true,
      text: 'Hero-calm',
      writes: [{ scope: 'chat', name: 'mood', value: 'calm' }],
      error: '',
    })
  })

  it('hands the sandbox a data-only whitelist, never provider settings', async () => {
    const seen: TemplateSandboxPayload[] = []
    setTemplateSandboxTransport(async (payload) => {
      seen.push(payload)
      return { text: payload.where, writes: [] }
    })
    const text = await renderSandboxedTemplate({
      code: '<%= char %>',
      where: 'sandbox-test',
      values: { char: 'Hero' },
      variables: { mood: 'calm' },
      globalVariables: {},
      worlds: [{ book: 'Lore', uid: 1, comment: 'Gate', content: 'The gate is open.' }],
      presets: [{ name: 'Style', content: 'Be brief.' }],
      character: { name: 'Hero' },
      characterName: 'Hero',
      allowWrites: true,
    })
    expect(text.text).toBe('sandbox-test')
    expect(seen).toHaveLength(1)
    const payload = seen[0]
    if (payload === undefined) {
      throw new Error('the sandbox transport was not called')
    }
    expect(Object.keys(payload).sort()).toEqual([
      'allowWrites',
      'body',
      'character',
      'characterName',
      'globalVariables',
      'presets',
      'values',
      'variables',
      'where',
      'worlds',
    ])
    expect(payload.body).toContain('__append')
  })
})
