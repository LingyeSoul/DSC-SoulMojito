export interface PngSize {
  readonly width: number
  readonly height: number
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

export const isPng = (bytes: Uint8Array): boolean =>
  bytes.length >= 8 && PNG_SIGNATURE.every((value, index) => bytes[index] === value)

/** Reads IHDR dimensions; throws when the file is not a structurally valid PNG. */
export const readPngSize = (bytes: Uint8Array): PngSize => {
  if (!isPng(bytes)) {
    throw new Error('Not a PNG: signature mismatch')
  }
  if (bytes.length < 33 || bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
    throw new Error('Not a PNG: IHDR chunk missing')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (width === 0 || height === 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`)
  }
  return { width, height }
}