import frauncesUrl from '@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2'

/** Family name registered in the FontFaceSet. Keep in sync with --mo-font-display (tokens.css). */
const FAMILY = 'Fraunces Variable'

/** Code points covered by the latin subset file. Everything else falls through the display stack. */
const LATIN_RANGE =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, ' +
  'U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'

/**
 * Registers the display face: Fraunces, latin subset only, with its weight and optical size
 * axes (so small numerals get the sturdy text cut and large headings the display cut).
 *
 * The face joins `document.fonts` only once it has loaded. Nothing awaits it, so first paint
 * never blocks and no text renders invisible. A failed load is cosmetic: the fallback stack
 * stays in place and the failure is reported to the console.
 */
export const loadDisplayFont = (): void => {
  const face = new FontFace(FAMILY, `url("${frauncesUrl}") format("woff2")`, {
    display: 'swap',
    style: 'normal',
    weight: '100 900',
    unicodeRange: LATIN_RANGE,
  })
  face.load().then(
    (loaded) => {
      document.fonts.add(loaded)
    },
    (error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn('[display-font] Fraunces latin failed to load, fallback stack stays', {
        url: frauncesUrl,
        error,
      })
    },
  )
}
