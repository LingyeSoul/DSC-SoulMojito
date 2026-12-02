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
    // Helper CDNs must not hold the iframe parser before <body> exists.
    expect(host).toContain('<script defer src="https://cdn.jsdelivr.net')
    expect(host).not.toContain('<script src="https://cdn.jsdelivr.net')
    expect(host).toContain(
      "script-src 'unsafe-inline' 'unsafe-eval' https://*.jsdelivr.net"
    )
    expect(host).toContain('__dshTavernStorage')
    expect(host).toContain('indexedDB')
    expect(host).toContain('token-123')
    expect(host).toContain('auto-probe')
    expect(host).toContain('document.title = \\"probe\\"')
    expect(host).toContain('var(--dt-viewport-height, 100vh)')
    expect(host).toContain('rgb(12, 34, 56)')
    // The seed is escaped before it reaches the surrounding prelude script.
    expect(host).toContain('\\u003c/script>')
    expect(host).not.toContain('</script><b>injected</b>')

    expect(plain).toBeDefined()
    expect(plain).toContain('__dshTavernStorage')
    expect(plain).not.toContain('auto-probe')
    expect(plain).not.toContain('document.title')
  })

  it('replays classic card scripts after the deferred helpers run', () => {
    const [html] = buildFrontendDocuments({
      token: 'nbtmc-card-scripts',
      messageId: 0,
      documents: [
        document(
          "<body><script>$('body').load('https://example.com/frontend.html')</script>" +
            '<script type="text/javascript; charset=utf-8">window.__charset = true</script>' +
            '<!-- <script>window.__commented = true</script> -->' +
            '<script nomodule>window.__legacy = true</script>' +
            '<script type="module">import probe from "https://example.com/probe.js"</script>' +
            '<script type="application/json">{"keep":true}</script></body>'
        ),
      ],
      scripts: [],
      scriptHostIndex: -1,
      storageSeed: {},
      externalResources: false,
      hostBackground: '#ffffff',
    })

    // The inline classic script no longer runs while the parser is still
    // waiting for jQuery; it is queued and replayed at DOMContentLoaded.
    expect(html).not.toContain("<script>$('body')")
    expect(html).toContain('data-dsh-deferred-scripts')
    expect(html).toContain('readystatechange')
    expect(html).toContain("$('body').load")
    // A charset parameter still describes a classic script.
    expect(html).toContain('window.__charset = true')
    // Comments, legacy-browser fallbacks and data blocks stay inert; modules
    // are queued with their type so top-level imports keep working after the
    // snapshot lands.
    expect(html).toContain('<!-- <script>window.__commented = true</script> -->')
    expect(html).toContain('<script nomodule>window.__legacy = true</script>')
    expect(html).not.toContain('<script type="module">import probe')
    expect(html).toContain('data-dsh-deferred-scripts')
    expect(html).toContain('\"module\":true')
    expect(html).toContain('type="application/json"')
  })

  it('defers card-owned classic external scripts as well', () => {
    const [html] = buildFrontendDocuments({
      token: 'nbtmc-card-external',
      messageId: 0,
      documents: [document('<body><script src="https://example.com/card.js"></script></body>')],
      scripts: [],
      scriptHostIndex: -1,
      storageSeed: {},
      externalResources: false,
      hostBackground: '#ffffff',
    })

    expect(html).toContain('<script src="https://example.com/card.js" defer>')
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
