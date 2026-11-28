export type TagMode = 'script' | 'escape' | 'raw' | 'comment'

export class TemplateSyntaxError extends Error {
  constructor(message: string, readonly source: string) {
    super(`template syntax error: ${message}`)
    this.name = 'TemplateSyntaxError'
  }
}

interface Tag {
  readonly mode: TagMode
  readonly code: string
  readonly trimNewline: boolean
  readonly slurpAfter: boolean
  readonly slurpBefore: boolean
}

const OPEN = '<%'
const CLOSE = '%>'

const readTag = (source: string, start: number): Tag & { readonly end: number } => {
  let index = start + OPEN.length
  let slurpBefore = false
  if (source[index] === '_') {
    slurpBefore = true
    index += 1
  }
  let mode: TagMode = 'script'
  const modeCharacter = source[index]
  if (modeCharacter === '=') {
    mode = 'escape'
    index += 1
  } else if (modeCharacter === '-') {
    mode = 'raw'
    index += 1
  } else if (modeCharacter === '#') {
    mode = 'comment'
    index += 1
  }

  let code = ''
  while (index < source.length) {
    if (source.startsWith('-%>', index)) {
      return { mode, code, trimNewline: true, slurpAfter: false, slurpBefore, end: index + 3 }
    }
    if (source.startsWith('_%>', index)) {
      return { mode, code, trimNewline: false, slurpAfter: true, slurpBefore, end: index + 3 }
    }
    if (source.startsWith(CLOSE, index)) {
      return { mode, code, trimNewline: false, slurpAfter: false, slurpBefore, end: index + 2 }
    }
    code += source[index]!
    index += 1
  }
  throw new TemplateSyntaxError(`unclosed tag at offset ${start} (mode=${mode})`, source)
}

export const tokenizeTemplate = (
  source: string
): Array<{ readonly text: string } | { readonly tag: Tag }> => {
  const tokens: Array<{ readonly text: string } | { readonly tag: Tag }> = []
  let text = ''
  let index = 0
  const flush = (): void => {
    if (text !== '') {
      tokens.push({ text })
      text = ''
    }
  }

  while (index < source.length) {
    if (source.startsWith('<%%', index)) {
      text += OPEN
      index += 3
      continue
    }
    if (source.startsWith('%%>', index)) {
      text += CLOSE
      index += 3
      continue
    }
    if (!source.startsWith(OPEN, index)) {
      text += source[index]!
      index += 1
      continue
    }
    flush()
    const tag = readTag(source, index)
    if (tag.slurpBefore) {
      const last = tokens[tokens.length - 1]
      if (last !== undefined && 'text' in last) {
        tokens[tokens.length - 1] = { text: last.text.replace(/\s+$/, '') }
      } else {
        text = ''
      }
    }
    tokens.push({ tag })
    index = tag.end
    if (tag.slurpAfter) {
      while (index < source.length && /\s/.test(source[index]!)) {
        index += 1
      }
    } else if (tag.trimNewline) {
      if (source.startsWith('\r\n', index)) {
        index += 2
      } else if (source[index] === '\n') {
        index += 1
      }
    }
  }
  flush()
  return tokens
}

/** Compiles an EJS subset to an async function body; the caller supplies append/escape. */
export const compileTemplateBody = (source: string): string => {
  const parts: string[] = []
  for (const token of tokenizeTemplate(source)) {
    if ('text' in token) {
      if (token.text !== '') {
        parts.push(`__append(${JSON.stringify(token.text)});`)
      }
      continue
    }
    const { mode, code } = token.tag
    if (mode === 'comment') {
      continue
    }
    if (mode === 'script') {
      if (code.trim() !== '') {
        parts.push(`${code}\n`)
      }
      continue
    }
    const expression = code.trim()
    if (expression === '') {
      continue
    }
    if (mode === 'escape') {
      parts.push(`__append(__escape(String(await (${expression}))));`)
    } else {
      parts.push(`__append(String(await (${expression})));`)
    }
  }
  return parts.join('\n')
}