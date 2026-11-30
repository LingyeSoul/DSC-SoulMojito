/**
 * Deterministic hue (0..359) for a name: FNV-1a over its code points. The same name always
 * maps to the same hue; different names spread across the whole wheel. The fill and ink
 * derived from the hue live in CSS (Avatar.module.css), so the tint follows the theme.
 */
export const hueOfName = (name: string): number => {
  let hash = 0x811c9dc5
  for (const char of name) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193)
  }
  return (hash >>> 0) % 360
}
