import type { ScriptProgressView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import styles from './ScriptProgressCard.module.css'

interface ScriptProgressCardProps {
  readonly character: string
  readonly chatId: string
  /** Changes after every stored floor, which is when script progress can move. */
  readonly refreshKey: number
}

/** A compact progress strip above the composer; it renders nothing without a bound script. */
export const ScriptProgressCard = ({ character, chatId, refreshKey }: ScriptProgressCardProps) => {
  const t = useTranslate()
  const progress = useAsyncValue<ScriptProgressView | null>(
    () => tavernRpc.call('scriptPlay.progress', { character, chatId }),
    `${character}\u0000${chatId}\u0000${String(refreshKey)}`
  )
  if (progress.value === null) {
    return null
  }
  const value = progress.value
  return (
    <details className={styles.card} data-testid="script-progress">
      <summary className={styles.summary}>
        <span className={styles.title}>{t('scriptPlayProgress')}</span>
        <span className={styles.name}>{value.scriptName}</span>
        <span className={styles.count}>
          {value.chunkIndex + 1} / {value.chunkCount}
        </span>
      </summary>
      <div className={styles.body}>
        <h4 className={styles.label}>{t('scriptPlayCurrent')}</h4>
        <p className={styles.preview}>{value.currentPreview}</p>
        {value.done ? (
          <p className={styles.done}>{t('scriptPlayDone')}</p>
        ) : value.nextPreview === '' ? null : (
          <>
            <h4 className={styles.label}>{t('scriptPlayNext')}</h4>
            <p className={styles.preview}>{value.nextPreview}</p>
          </>
        )}
      </div>
    </details>
  )
}