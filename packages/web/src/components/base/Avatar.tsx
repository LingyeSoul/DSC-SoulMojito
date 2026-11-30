import type { CSSProperties } from 'react'
import { hueOfName } from './avatarHue.js'
import { IconUser16 } from './icons-extra.js'
import styles from './Avatar.module.css'

export type AvatarProps = {
  readonly name: string
  /** Image URL; null renders the first grapheme of the name instead. */
  readonly src: string | null
  /** Edge length in pixels. */
  readonly size: number
  /** Fill hue (0..359); null derives it from the name. */
  readonly hue: number | null
  readonly shape: 'circle' | 'rounded'
}

/** Smallest legible initial: the 12px floor of the type scale. */
const MIN_INITIAL_PX = 12

/** First grapheme of a name, or null when it has none. */
const firstGrapheme = (name: string): string | null => {
  const trimmed = name.trim()
  if (trimmed === '') {
    return null
  }
  // Firefox before 125 has no Segmenter; code points still cover everything but combining marks.
  if (typeof Intl.Segmenter === 'undefined') {
    return Array.from(trimmed)[0] ?? null
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const first = segmenter.segment(trimmed)[Symbol.iterator]().next().value?.segment
  return first ?? null
}

/**
 * Portrait or initial for a name. Decorative: the image has an empty alt and the caller
 * renders the name beside it.
 */
export const Avatar = ({ name, src, size, hue, shape }: AvatarProps) => {
  const fillHue = hue === null ? hueOfName(name) : hue
  const initial = firstGrapheme(name)
  return (
    <span
      className={styles.avatar}
      aria-hidden="true"
      style={
        {
          width: size,
          height: size,
          borderRadius: shape === 'circle' ? '50%' : '25%',
          '--avatar-hue': fillHue,
          fontSize: Math.max(MIN_INITIAL_PX, Math.round(size * 0.42)),
        } as CSSProperties
      }
    >
      {src !== null ? (
        <img className={styles.image} src={src} alt="" width={size} height={size} />
      ) : initial === null ? (
        <IconUser16 />
      ) : (
        initial
      )}
    </span>
  )
}
