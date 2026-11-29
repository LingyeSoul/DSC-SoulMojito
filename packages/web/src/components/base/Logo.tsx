import styles from './Logo.module.css'

export type LogoProps = {
  /** Edge length in pixels. The mark is slightly taller than wide and centres itself. */
  readonly size: number
}

const GLASS = 'M-58-78C-58-20-34 10 0 10c34 0 58-30 58-88z'
const DRINK = 'M-54.3-52C-54.3-21-32.4 8.1 0 8.1 32.4 8.1 54.3-21 54.3-52z'
const FOOT = 'M0 10v48M-22 58h44'
const LEAF = 'M0 0C10-12 30-14 42-4 32 6 10 8 0 0z'

/**
 * Mojito glass mark. Drink, outline and leaf follow the theme through tokens; decorative,
 * the wordmark beside it carries the name.
 */
export const Logo = ({ size }: LogoProps) => (
  <svg
    className={styles.logo}
    width={size}
    height={size}
    viewBox="-90 -100 180 190"
    aria-hidden="true"
    focusable="false"
  >
    <path className={styles.glass} d={GLASS} />
    <path className={styles.drink} d={DRINK} />
    <rect
      className={styles.ice}
      x="-30"
      y="-38"
      width="18"
      height="18"
      rx="3"
      opacity={0.75}
      transform="rotate(18 -21 -29)"
    />
    <rect
      className={styles.ice}
      x="6"
      y="-22"
      width="15"
      height="15"
      rx="3"
      opacity={0.7}
      transform="rotate(-12 13 -14)"
    />
    <circle className={styles.ice} cx="-12" cy="-58" r="3.5" opacity={0.9} />
    <circle className={styles.ice} cx="18" cy="-46" r="2.5" opacity={0.8} />
    <circle className={styles.ice} cx="0" cy="-34" r="2" opacity={0.7} />
    <path className={styles.outline} d={GLASS} />
    <path className={styles.outline} d={FOOT} />
    <path className={styles.leaf} d={LEAF} transform="translate(-14 -66) rotate(-38)" />
  </svg>
)
