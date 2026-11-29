import { useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { exportBackup, mergeBackup, replaceLibraryWithBackup } from '../../services/library.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { IconDownload16, IconUpload16 } from '../base/icons-extra.js'
import { showToast } from '../base/toastState.js'
import styles from './Library.module.css'

interface PendingRestore {
  readonly file: File
}

/** A way to bring an archive's content back: how many entries it stored, or a reported failure. */
type Restore = (file: File) => Promise<number>

/** Whole-library backup: everything out to one ZIP, and back in from one. */
export const BackupSection = () => {
  const t = useTranslate()
  const mergeInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingRestore | null>(null)

  // The library service reports a failed import with its cause; here it only ends the busy state.
  const restore = async (file: File, action: Restore): Promise<void> => {
    setBusy(true)
    try {
      const imported = await action(file)
      showToast(t('libraryBackupImported', { count: imported }))
    } catch {
      setBusy(false)
      setPending(null)
      return
    }
    setBusy(false)
    setPending(null)
  }

  return (
    <div className={styles.stack}>
      <h2 className={styles.sectionTitle}>{t('libraryBackupTitle')}</h2>

      <div className={styles.row}>
        <div className={styles.rowText}>
          <span className={styles.rowLabel}>{t('libraryBackupExport')}</span>
          <span className={styles.rowHint}>{t('libraryBackupExportHint')}</span>
        </div>
        <Button
          variant="outlined"
          size="s"
          data-testid="backup-export"
          disabled={busy}
          onClick={() => void exportBackup().catch(() => undefined)}
        >
          <IconDownload16 />
          {t('libraryExport')}
        </Button>
      </div>

      <div className={styles.row}>
        <div className={styles.rowText}>
          <span className={styles.rowLabel}>{t('libraryBackupImport')}</span>
          <span className={styles.rowHint}>{t('libraryBackupImportHint')}</span>
        </div>
        <div className={styles.rowActions}>
          <Button
            variant="outlined"
            size="s"
            data-testid="backup-import"
            disabled={busy}
            onClick={() => mergeInputRef.current?.click()}
          >
            <IconUpload16 />
            {t('libraryImport')}
          </Button>
          <Button
            variant="dangerOutlined"
            size="s"
            data-testid="backup-import-replace"
            disabled={busy}
            onClick={() => replaceInputRef.current?.click()}
          >
            {t('libraryBackupReplace')}
          </Button>
        </div>
      </div>
      <p className={styles.rowHint}>{t('libraryBackupReplaceHint')}</p>

      <input
        ref={mergeInputRef}
        type="file"
        hidden
        accept=".zip,application/zip"
        data-testid="backup-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void restore(file, mergeBackup)
          }
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        hidden
        accept=".zip,application/zip"
        data-testid="backup-replace-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            setPending({ file })
          }
        }}
      />

      <ConfirmDialog
        open={pending !== null}
        title={t('libraryBackupImportTitle')}
        description={t('libraryBackupImportBody')}
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          if (pending !== null) {
            void restore(pending.file, replaceLibraryWithBackup)
          }
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  )
}
