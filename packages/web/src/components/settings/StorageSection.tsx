import { useState } from 'react'
import type { StorageInfo } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { refreshStorageInfo, useChatStore } from '../../services/chat/store.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { formatBytes } from '../../utils/format.js'
import { Button } from '../base/Button.js'
import { ProgressBar } from '../base/ProgressBar.js'
import { Tag } from '../base/Tag.js'
import { reportError } from '../../services/chat/report.js'
import styles from './Settings.module.css'

/** Storage: how much of the browser's quota this workspace uses, and whether it is persisted. */
export const StorageSection = () => {
  const t = useTranslate()
  const storage = useChatStore((state) => state.storage)
  const [requesting, setRequesting] = useState(false)

  const requestPersistence = async (): Promise<void> => {
    setRequesting(true)
    try {
      await tavernRpc.call('storage.persist', null)
      await refreshStorageInfo()
    } catch (error) {
      reportError('actionRequestStoragePersist', error)
    } finally {
      setRequesting(false)
    }
  }

  const usage = storageOf(storage)
  const quota = storage?.quota ?? null
  const persistable = storage?.persistable !== false

  return (
    <div className={styles.stack}>
      <h2 className={styles.sectionTitle}>{t('settingsSectionStorage')}</h2>
      {quota === null || usage === null ? (
        <p className={styles.inlineHint}>{t('storageUnknown')}</p>
      ) : (
        <>
          <ProgressBar value={usage / quota} label={t('storageUsed')} />
          <p className={styles.inlineHint} data-testid="storage-usage">
            {t('storageUsed')} {formatBytes(usage)} · {t('storageQuota')} {formatBytes(quota)}
          </p>
        </>
      )}
      <hr className={styles.divider} />
      <div className={styles.inline}>
        <div className={styles.inlineText}>
          <span className={styles.inlineLabel}>{t('storagePersistTitle')}</span>
          <span className={styles.inlineHint}>{t('storagePersistHint')}</span>
        </div>
        <Tag tone={storage?.persisted === true ? 'mint' : 'neutral'} onRemove={null}>
          {storage?.persisted === true ? t('storagePersistOn') : t('storagePersistOff')}
        </Tag>
      </div>
      {storage?.persisted === true ? null : persistable ? (
        <div className={styles.actions}>
          <Button
            variant="outlined"
            size="m"
            block={false}
            disabled={requesting}
            data-testid="storage-persist"
            onClick={() => void requestPersistence()}
          >
            {t('storagePersistAction')}
          </Button>
        </div>
      ) : (
        <p className={styles.inlineHint} data-testid="storage-persist-unsupported">
          {t('storagePersistUnsupported')}
        </p>
      )}
    </div>
  )
}

const storageOf = (storage: StorageInfo | null): number | null => (storage === null ? null : storage.usage)
