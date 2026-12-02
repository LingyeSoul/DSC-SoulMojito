import { useEffect, useState } from 'react'
import type { StorageInfo } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { refreshStorageInfo, useChatStore } from '../../services/chat/store.js'
import { formatBytes } from '../../utils/format.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { ProgressBar } from '../base/ProgressBar.js'
import { Tag } from '../base/Tag.js'
import { clearAllFrontendLocalStorage } from '../frontend/frontendStorage.js'
import { reportError } from '../../services/chat/report.js'
import styles from './Settings.module.css'

interface PersistState {
  readonly supported: boolean
  readonly persisted: boolean
}

/**
 * Storage: how much of the browser's quota this workspace uses, whether it is
 * persisted, and a destructive clear for card-frontend data. Persistence is
 * requested on the window: Chromium does not expose `persist()` inside the
 * Tavern worker, so asking from the worker falsely reported it unsupported.
 */
export const StorageSection = () => {
  const t = useTranslate()
  const storage = useChatStore((state) => state.storage)
  const [requesting, setRequesting] = useState(false)
  const [persistState, setPersistState] = useState<PersistState | null>(null)
  const [denied, setDenied] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    const manager = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (manager === undefined || typeof manager.persist !== 'function') {
      setPersistState({ supported: false, persisted: false })
      return
    }
    if (typeof manager.persisted !== 'function') {
      setPersistState({ supported: true, persisted: false })
      return
    }
    void manager.persisted().then(
      (persisted) => setPersistState({ supported: true, persisted }),
      () => setPersistState({ supported: true, persisted: false })
    )
  }, [])

  const requestPersistence = async (): Promise<void> => {
    const manager = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (manager === undefined || typeof manager.persist !== 'function') {
      setPersistState({ supported: false, persisted: false })
      return
    }
    setRequesting(true)
    try {
      const persisted = await manager.persist()
      setPersistState({ supported: true, persisted })
      setDenied(!persisted)
      await refreshStorageInfo()
    } catch (error) {
      reportError('actionRequestStoragePersist', error)
    } finally {
      setRequesting(false)
    }
  }

  const clearFrontendStorage = async (): Promise<void> => {
    setClearing(true)
    try {
      const { clearAllFrontendIdb } = await import('../frontend/frontendIdb.js')
      await clearAllFrontendIdb()
      clearAllFrontendLocalStorage()
      await refreshStorageInfo()
      setConfirmClear(false)
    } catch (error) {
      reportError('actionClearFrontendStorage', error)
    } finally {
      setClearing(false)
    }
  }

  const usage = storageOf(storage)
  const quota = storage?.quota ?? null
  const persisted = persistState?.persisted ?? storage?.persisted === true
  const persistable = persistState?.supported ?? true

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
        <Tag tone={persisted ? 'mint' : 'neutral'} onRemove={null}>
          {persisted ? t('storagePersistOn') : t('storagePersistOff')}
        </Tag>
      </div>
      {persisted ? null : persistable ? (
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
      {denied ? (
        <p className={styles.inlineHint} data-testid="storage-persist-denied">
          {t('storagePersistDenied')}
        </p>
      ) : null}
      <hr className={styles.divider} />
      <div className={styles.inline}>
        <div className={styles.inlineText}>
          <span className={styles.inlineLabel}>{t('storageFrontendTitle')}</span>
          <span className={styles.inlineHint}>{t('storageFrontendHint')}</span>
        </div>
      </div>
      <div className={styles.actions}>
        <Button
          variant="dangerOutlined"
          size="m"
          block={false}
          data-testid="storage-frontend-clear"
          onClick={() => setConfirmClear(true)}
        >
          {t('storageFrontendClear')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirmClear}
        title={t('storageFrontendClearTitle')}
        description={t('storageFrontendClearBody')}
        confirmLabel={t('storageFrontendClear')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={clearing}
        onConfirm={() => void clearFrontendStorage()}
        onCancel={() => {
          if (!clearing) {
            setConfirmClear(false)
          }
        }}
      />
    </div>
  )
}

const storageOf = (storage: StorageInfo | null): number | null =>
  storage === null ? null : storage.usage
