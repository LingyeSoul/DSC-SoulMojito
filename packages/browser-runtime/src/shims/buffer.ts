/**
 * Browser stand-in for the two `Buffer` calls the vendored `tavern-format` PNG
 * helpers make: `Buffer.from(x, 'base64' | 'utf8').toString('base64' | 'utf8')`.
 * The vendored source is copied verbatim and must not be edited, so the build
 * injects this class wherever that source references the free `Buffer` binding.
 * Any other encoding throws: a new Node-only call site must fail loudly instead
 * of silently producing wrong bytes.
 */

type Encoding = 'utf8' | 'utf-8' | 'base64'

const isEncoding = (value: string): value is Encoding =>
  value === 'utf8' || value === 'utf-8' || value === 'base64'

const decoder = new TextDecoder('utf-8', { fatal: true })
const encoder = new TextEncoder()

const decodeBase64 = (value: string): Uint8Array => {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

export class BrowserBuffer {
  private constructor(private readonly bytes: Uint8Array) {}

  static from(input: string | Uint8Array, encoding: Encoding): BrowserBuffer {
    if (!isEncoding(encoding)) {
      throw new Error(`BrowserBuffer.from does not support encoding "${String(encoding)}"`)
    }
    if (input instanceof Uint8Array) {
      return new BrowserBuffer(new Uint8Array(input))
    }
    return new BrowserBuffer(encoding === 'base64' ? decodeBase64(input) : encoder.encode(input))
  }

  toString(encoding: Encoding): string {
    if (!isEncoding(encoding)) {
      throw new Error(`BrowserBuffer.toString does not support encoding "${String(encoding)}"`)
    }
    return encoding === 'base64' ? encodeBase64(this.bytes) : decoder.decode(this.bytes)
  }

  get length(): number {
    return this.bytes.length
  }
}
