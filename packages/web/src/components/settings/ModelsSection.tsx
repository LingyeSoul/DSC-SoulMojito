import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  activateProfile,
  deleteProfile,
  isLocalEndpoint,
  readProfileKey,
  useProviders,
  type ProviderProfile,
} from '../../services/provider.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { IconServer16, IconStar16, IconTrash16 } from '../base/icons-extra.js'
import { Tag } from '../base/Tag.js'
import { ProfileForm } from './ProfileForm.js'
import styles from './Models.module.css'

/** Model services: the saved endpoints, which one is in use, and the form that edits one. */
export const ModelsSection = () => {
  const t = useTranslate()
  const profiles = useProviders((state) => state.profiles)
  const activeId = useProviders((state) => state.activeId)
  const [editing, setEditing] = useState<ProviderProfile | null | 'new'>(null)
  const [deleting, setDeleting] = useState<ProviderProfile | null>(null)

  if (editing !== null) {
    return (
      <div className={styles.wrap}>
        <h2 className={styles.title}>{editing === 'new' ? t('modelsNewProfile') : editing.name}</h2>
        <ProfileForm
          profile={editing === 'new' ? null : editing}
          onSaved={() => setEditing(null)}
          onCancel={() => setEditing(null)}
        />
      </div>
    )
  }

  if (profiles.length === 0) {
    return (
      <div className={styles.wrap}>
        <EmptyState
          icon={<IconServer16 />}
          title={t('modelsEmptyTitle')}
          description={t('modelsEmptyBody')}
          actions={
            <Button
              variant="primary"
              size="m"
              data-testid="model-add"
              onClick={() => setEditing('new')}
            >
              {t('modelsAdd')}
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <h2 className={styles.title}>{t('settingsSectionModels')}</h2>
        <Button
          variant="outlined"
          size="s"
          data-testid="model-add"
          onClick={() => setEditing('new')}
        >
          {t('modelsAdd')}
        </Button>
      </div>
      <ul className={styles.list}>
        {profiles.map((profile) => {
          const active = profile.id === activeId
          const keyMissing = readProfileKey(profile.id) === '' && !isLocalEndpoint(profile.baseUrl)
          return (
            <li key={profile.id} className={styles.row} data-testid="model-profile">
              <div className={styles.info}>
                <span className={styles.name}>
                  {profile.name}
                  <span className={styles.count}>
                    {profile.models.length === 1
                      ? t('modelsModelCountOne')
                      : t('modelsModelCount', { count: profile.models.length })}
                  </span>
                  {active ? (
                    <Tag tone="mint" onRemove={null}>
                      {t('modelsActive')}
                    </Tag>
                  ) : null}
                  {keyMissing ? (
                    <Tag tone="rum" onRemove={null}>
                      {t('modelsNoKey')}
                    </Tag>
                  ) : null}
                </span>
                <span className={styles.detail}>
                  {profile.models.length === 0
                    ? t('modelMissing')
                    : profile.models.map((model) => model.id).join(', ')}{' '}
                  · {profile.baseUrl}
                </span>
              </div>
              <div className={styles.rowActions}>
                {active ? null : (
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconStar16 />}
                    tooltip={t('modelsActivate')}
                    data-testid="model-activate"
                    onClick={() => activateProfile(profile.id)}
                  />
                )}
                <Button
                  variant="outlined"
                  size="s"
                  data-testid="model-edit"
                  onClick={() => setEditing(profile)}
                >
                  {t('edit')}
                </Button>
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('modelsDelete')}
                  data-testid="model-delete"
                  onClick={() => setDeleting(profile)}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        title={t('modelsDeleteTitle')}
        description={t('modelsDeleteBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          if (deleting !== null) {
            deleteProfile(deleting.id)
          }
          setDeleting(null)
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
