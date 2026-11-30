import { describe, expect, it } from 'vitest'
import { buildFrontendDocuments } from '../src/tavern/frontend.js'

const document = (html: string): { kind: 'fragment'; html: string } => ({ kind: 'fragment', html })

describe('frontend documents', () => {
  it('embeds the helper prelude, storage shims and the shared scripts', () => {
    const [host, plain] = buildFrontendDocuments({
      token: 'token-123',
      messageId: 4,
      documents: [
        document('<style>.card{height:100vh}</style><div id="card">frontend</div>'),
        document('<div id="plain">plain</div>'),
      ],
      scripts: [
        { id: 'auto-probe', name: 'Auto probe', info: '', content: 'document.title = "probe"' },
      ],
      scriptHostIndex: 0,
      storageSeed: { settings: '</script><b>injected</b>' },
      externalResources: false,
      hostBackground: 'rgb(12, 34, 56)',
    })

    expect(host).toContain('Content-Security-Policy')
    expect(host).toContain('https://fonts.googleapis.com')
    expect(host).toContain(
      "script-src 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net"
    )
    expect(host).toContain('__dshTavernStorage')
    expect(host).toContain('indexedDB')
    expect(host).toContain('token-123')
    expect(host).toContain('auto-probe')
    expect(host).toContain('document.title = "probe"')
    expect(host).toContain('var(--dt-viewport-height, 100vh)')
    expect(host).toContain('rgb(12, 34, 56)')
    // The seed is escaped before it reaches the surrounding prelude script.
    expect(host).toContain('\\u003c/script>')
    expect(host).not.toContain('</script><b>injected</b>')

    expect(plain).toBeDefined()
    expect(plain).toContain('__dshTavernStorage')
    expect(plain).not.toContain('auto-probe')
    expect(plain).not.toContain('document.title = "probe"')
  })

  it('opens scripts and styles to any HTTPS source when external resources are enabled', () => {
    const [html] = buildFrontendDocuments({
      token: 'nbtmc-csp',
      messageId: 0,
      documents: [document('<div>external</div>')],
      scripts: [],
      scriptHostIndex: -1,
      storageSeed: {},
      externalResources: true,
      hostBackground: '#ffffff',
    })

    expect(html).toContain("script-src 'unsafe-inline' 'unsafe-eval' https:")
    expect(html).toContain("style-src 'unsafe-inline' https:")
    expect(html).toContain("frame-src 'none'")
  })
})
