import { describe, expect, it } from 'vitest'
import { BrowserBuffer } from '../src/shims/buffer.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

describe('BrowserBuffer', () => {
  it('round-trips UTF-8 text through base64, including text outside Latin-1', () => {
    const text = '角色卡 "Mira" — ✓ 東京'
    const encoded = BrowserBuffer.from(text, 'utf8').toString('base64')
    expect(encoded).toBe(Buffer.from(text, 'utf8').toString('base64'))
    expect(BrowserBuffer.from(encoded, 'base64').toString('utf8')).toBe(text)
  })

  it('decodes base64 written by Node and encodes bytes Node can decode', () => {
    const nodeEncoded = Buffer.from('plain ascii and 中文', 'utf8').toString('base64')
    expect(BrowserBuffer.from(nodeEncoded, 'base64').toString('utf-8')).toBe('plain ascii and 中文')
    const fromBytes = BrowserBuffer.from(new Uint8Array([0, 255, 1, 254]), 'utf8')
    expect(fromBytes.length).toBe(4)
    expect(Buffer.from(fromBytes.toString('base64'), 'base64')).toEqual(Buffer.from([0, 255, 1, 254]))
  })

  it('matches the TextEncoder output for utf8 input', () => {
    const text = 'héllo 世界'
    expect(BrowserBuffer.from(text, 'utf8').toString('utf8')).toBe(decoder.decode(encoder.encode(text)))
  })

  it('throws for encodings it does not implement instead of returning wrong bytes', () => {
    expect(() => BrowserBuffer.from('abc', 'hex' as never)).toThrow('does not support encoding "hex"')
    expect(() => BrowserBuffer.from('abc', 'utf8').toString('latin1' as never)).toThrow(
      'does not support encoding "latin1"'
    )
  })

  it('rejects base64 that is not valid UTF-8', () => {
    // "/w==" decodes to the lone continuation byte 0xFF.
    expect(() => BrowserBuffer.from('/w==', 'base64').toString('utf8')).toThrow()
  })
})
