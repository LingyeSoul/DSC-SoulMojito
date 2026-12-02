const MARKDOWN_MARKS = /(\*\*\*|___|\*\*|__|\*|_|~~|`+|#+\s+|>\s+|^\s*[-*+]\s+)/gm
const MACRO = /\{\{[^}]*\}\}/g
const XML_TAG = /<\/?[a-zA-Z][^>]*>/g
const DOCTYPE = /<!doctype[^>]*>/gi
const SCRIPT_STYLE_BLOCK = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
// Fence lines carry a language token ("html") that the mark cleanup would leave behind.
const CODE_FENCE = /```[^\n]*\n?/g
const WHITESPACE = /\s+/g

/**
 * The plain-text reading of a message for previews: markup, macros and tags
 * removed, whitespace collapsed, cut at `maxLength` with an ellipsis.
 */
export const excerpt = (text: string, maxLength: number): string => {
  const plain = text
    .replace(SCRIPT_STYLE_BLOCK, '')
    .replace(CODE_FENCE, '')
    .replace(DOCTYPE, '')
    .replace(XML_TAG, '')
    .replace(MACRO, '')
    .replace(MARKDOWN_MARKS, '')
    .replace(WHITESPACE, ' ')
    .trim()
  if (plain.length <= maxLength) {
    return plain
  }
  return `${plain.slice(0, maxLength).trimEnd()}…`
}
