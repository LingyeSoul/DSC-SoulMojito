import type { ReactNode } from 'react'
import styles from './Kbd.module.css'

export type KbdProps = {
  /** Key or key combination, such as "Esc" or "Ctrl + K". */
  readonly children: ReactNode
}

/** A keyboard key, drawn as a small key cap. */
export const Kbd = ({ children }: KbdProps) => <kbd className={styles.kbd}>{children}</kbd>
