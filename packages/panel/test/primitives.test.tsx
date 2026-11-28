import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Button, Input, MarkdownText, Modal, Pill, Tooltip } from '../src/primitives.js'

describe('UI primitives', () => {
  it('renders Markdown as escaped React nodes, never raw HTML', () => {
    const html = renderToStaticMarkup(
      <MarkdownText text={'# Title\n\n**bold** and `inline`\n\n<script>alert(1)</script>'} />,
    )
    expect(html).toContain('Title')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<code')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('renders safe links and refuses executable targets', () => {
    const html = renderToStaticMarkup(
      <MarkdownText text={'[docs](https://example.com) and [bad](javascript:alert(1))'} />,
    )
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).not.toContain('javascript:')
  })

  it('renders Markdown lists and fences without dropping content', () => {
    const html = renderToStaticMarkup(<MarkdownText text={'- one\n- two\n\n```js\nconst a = 1\n```'} />)
    expect(html).toContain('<li>one</li>')
    expect(html).toContain('<li>two</li>')
    expect(html).toContain('const a = 1')
  })

  it('renders a disabled button that cannot submit a form', () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" disabled>
        Save
      </Button>,
    )
    expect(html).toContain('type="button"')
    expect(html).toContain('disabled=""')
    expect(html).toContain('Save')
  })

  it('renders a dialog for an open modal and nothing for a closed one', () => {
    expect(renderToStaticMarkup(<Modal open={false} onClose={() => undefined} title="Editor" />)).toBe('')
    const html = renderToStaticMarkup(
      <Modal open onClose={() => undefined} title="Editor" closeLabel="Close editor">
        <p>body</p>
      </Modal>,
    )
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-label="Close editor"')
    expect(html).toContain('body')
  })

  it('renders a headless modal without built-in chrome', () => {
    const html = renderToStaticMarkup(
      <Modal open headless onClose={() => undefined} title="Editor">
        <p>body</p>
      </Modal>,
    )
    expect(html).toContain('role="dialog"')
    expect(html).not.toContain('<h2')
    expect(html).not.toContain('aria-label="Close"')
  })

  it('renders input, pill, and tooltip triggers', () => {
    const html = renderToStaticMarkup(
      <>
        <Input value="abc" aria-label="Filter" icon={<span>i</span>} onChange={() => undefined} />
        <Pill active>Active</Pill>
        <Tooltip label="Open" side="right">
          <button type="button">trigger</button>
        </Tooltip>
      </>,
    )
    expect(html).toContain('value="abc"')
    expect(html).toContain('aria-label="Filter"')
    expect(html).toContain('Active')
    expect(html).toContain('trigger')
    expect(html).not.toContain('role="tooltip"')
  })
})
