import { describe, expect, it } from 'vitest'
import { renderTemplate } from '../src/template/runtime.js'
import { compileTemplateBody } from '../src/template/syntax.js'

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
})
