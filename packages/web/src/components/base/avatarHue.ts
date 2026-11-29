/** Saturation and lightness of the avatar fill, as fractions. */
const SATURATION = 0.42
const LIGHTNESS = 0.52

/**
 * Deterministic hue (0..359) for a name: FNV-1a over its code points. The same name always
 * maps to the same hue; different names spread across the whole wheel.
 */
export const hueOfName = (name: string): number => {
  let hash = 0x811c9dc5
  for (const char of name) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193)
  }
  return (hash >>> 0) % 360
}

/** Avatar fill for a hue. */
export const avatarFill = (hue: number): string =>
  `hsl(${hue} ${SATURATION * 100}% ${LIGHTNESS * 100}%)`

const toLinear = (channel: number): number => {
  const srgb = channel / 255
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
}

/** WCAG relative luminance of the avatar fill. */
const fillLuminance = (hue: number): number => {
  const chroma = (1 - Math.abs(2 * LIGHTNESS - 1)) * SATURATION
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1))
  const [r, g, b] =
    hue < 60
      ? [chroma, second, 0]
      : hue < 120
        ? [second, chroma, 0]
        : hue < 180
          ? [0, chroma, second]
          : hue < 240
            ? [0, second, chroma]
            : hue < 300
              ? [second, 0, chroma]
              : [chroma, 0, second]
  const lift = (channel: number): number => (channel + LIGHTNESS - chroma / 2) * 255
  return 0.2126 * toLinear(lift(r)) + 0.7152 * toLinear(lift(g)) + 0.0722 * toLinear(lift(b))
}

/**
 * Ink for an initial drawn on the avatar fill. White clears 4.5:1 while the fill's luminance
 * is at most 0.18; pure black clears it above 0.175, so the thresholds overlap and no hue is
 * left with a weak ink.
 */
export const inkOfHue = (hue: number): string => (fillLuminance(hue) <= 0.18 ? '#ffffff' : '#000000')
