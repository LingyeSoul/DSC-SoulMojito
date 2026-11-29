import type { DataBankHitView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import styles from './DataBankHits.module.css'

interface DataBankHitsProps {
  readonly hits: readonly DataBankHitView[]
  /** Shown when the query ran and matched nothing; null before the first search. */
  readonly emptyText: string | null
  readonly listTestId: string
  readonly itemTestId: string
}

/** Lexical search results: the source file and chunk, the score, then the matching passage. */
export const DataBankHits = ({ hits, emptyText, listTestId, itemTestId }: DataBankHitsProps) => {
  const t = useTranslate()
  if (hits.length === 0) {
    return emptyText === null ? null : (
      <p className={styles.empty} data-testid={`${listTestId}-empty`}>
        {emptyText}
      </p>
    )
  }
  return (
    <ul className={styles.hits} data-testid={listTestId}>
      {hits.map((hit) => (
        <li
          key={`${hit.id}-${String(hit.chunkIndex)}`}
          className={styles.hit}
          data-testid={itemTestId}
        >
          <div className={styles.hitHead}>
            <span className={styles.hitSource}>{hit.name}</span>
            <span className={styles.hitMeta}>
              {t('dataBankChunkLabel', { index: hit.chunkIndex + 1 })} ·{' '}
              {t('dataBankScoreLabel', { score: hit.score.toFixed(3) })}
            </span>
          </div>
          <p className={styles.hitText}>{hit.text.trim()}</p>
        </li>
      ))}
    </ul>
  )
}
