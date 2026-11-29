import clsx from 'clsx'
import { useState } from 'react'
import type { ReasoningEffort } from '@dsc/contracts'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  activateProfile,
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORTS,
  setProfileReasoningEffort,
  useProviders,
  type ActiveProvider,
} from '../../services/provider.js'
import { openSettings } from '../settings/settingsDialogState.js'
import {
  IconCheckOutline16,
  IconChevronRightOutline14,
  IconThinkOutline14,
} from '../base/icons.js'
import {
  IconChevronDown16,
  IconSearch16,
  IconSparkles16,
  IconX16,
} from '../base/icons-extra.js'
import { Input } from '../ui/input.js'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import { Slider } from '../ui/slider.js'
import styles from './ModelPicker.module.css'

const EFFORT_LABEL: Readonly<Record<ReasoningEffort, TranslationKey>> = {
  off: 'reasoningEffortOff',
  low: 'reasoningEffortLow',
  medium: 'reasoningEffortMedium',
  high: 'reasoningEffortHigh',
}

/** The model chip of the composer: saved services, their search, and the reasoning slider. */
export const ModelPicker = ({
  active,
  providerReady,
}: {
  readonly active: ActiveProvider | null
  readonly providerReady: boolean
}) => {
  const t = useTranslate()
  const profiles = useProviders((state) => state.profiles)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const needle = query.trim().toLowerCase()
  const visible =
    needle === ''
      ? profiles
      : profiles.filter(
          (profile) =>
            profile.name.toLowerCase().includes(needle) ||
            profile.model.toLowerCase().includes(needle)
        )
  const effort = active?.profile.reasoningEffort ?? DEFAULT_REASONING_EFFORT
  const effortIndex = REASONING_EFFORTS.indexOf(effort)
  const triggerLabel =
    active === null ? t('modelSelect') : providerReady ? active.profile.model : t('modelMissing')

  const manage = (): void => {
    setOpen(false)
    openSettings('models')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
        }
      }}
    >
      <PopoverTrigger
        data-testid="model-picker"
        className={clsx(styles.trigger, !providerReady && styles.triggerMissing)}
        title={active === null ? t('modelSelect') : active.profile.name}
      >
        <span className={styles.triggerName}>{triggerLabel}</span>
        {active === null || effort === 'off' ? null : (
          <span className={styles.effortTag}>{t(EFFORT_LABEL[effort])}</span>
        )}
        <IconChevronDown16 />
      </PopoverTrigger>
      <PopoverContent
        data-testid="model-picker-panel"
        side="top"
        align="start"
        sideOffset={6}
        className="glass-scope dark max-h-[min(70vh,520px)] w-[340px] max-w-[calc(100vw-1rem)] gap-0 overflow-hidden rounded-xl p-0"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-2">
          <span className="flex text-brand" aria-hidden="true">
            <IconSparkles16 />
          </span>
          <span className="text-sm font-semibold text-foreground">{t('modelPickerTitle')}</span>
          <span className="rounded-full bg-muted px-1.5 text-xs leading-[18px] text-muted-foreground">
            {profiles.length}
          </span>
          <button
            type="button"
            data-testid="model-picker-manage"
            className="ml-auto flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={t('modelPickerManage')}
            title={t('modelPickerManage')}
            onClick={manage}
          >
            <IconChevronRightOutline14 />
          </button>
        </div>
        <div className="flex min-h-0 flex-col overflow-y-auto">
          <div className="flex items-center gap-2 px-4 py-2">
            <span className="shrink-0 text-sm text-muted-foreground">{t('modelPickerModels')}</span>
            <div className="relative min-w-0 flex-1">
              <span
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              >
                <IconSearch16 />
              </span>
              <Input
                data-testid="model-picker-search"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder={t('modelPickerSearch')}
                aria-label={t('modelPickerSearch')}
                autoComplete="off"
                className="h-8 rounded-full pr-8 pl-8 text-sm"
              />
              {query === '' ? null : (
                <button
                  type="button"
                  className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={t('clear')}
                  onClick={() => setQuery('')}
                >
                  <IconX16 />
                </button>
              )}
            </div>
          </div>
          {profiles.length === 0 ? (
            <div className="px-4 py-4 text-center">
              <p className="mb-2 text-sm text-muted-foreground">{t('modelPickerEmpty')}</p>
              <button
                type="button"
                data-testid="model-picker-add"
                className="rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
                onClick={manage}
              >
                {t('modelPickerAdd')}
              </button>
            </div>
          ) : visible.length === 0 ? (
            <p className="px-4 py-4 text-center text-sm text-muted-foreground">
              {t('modelPickerNoResults')}
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto px-2 pb-2">
              {visible.map((profile) => {
                const selected = profile.id === active?.profile.id
                return (
                  <button
                    key={profile.id}
                    type="button"
                    data-testid="model-picker-option"
                    data-profile-id={profile.id}
                    aria-pressed={selected}
                    className={clsx(
                      'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
                      selected && 'bg-accent'
                    )}
                    onClick={() => {
                      activateProfile(profile.id)
                      setOpen(false)
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {profile.model === '' ? t('modelMissing') : profile.model}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {profile.name}
                      </span>
                    </span>
                    {selected ? (
                      <span className="flex text-brand" aria-hidden="true">
                        <IconCheckOutline16 />
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          )}
          <div className="border-t border-border px-4 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <span className="flex" aria-hidden="true">
                  <IconThinkOutline14 />
                </span>
                {t('reasoningEffort')}
              </span>
              <span data-testid="reasoning-value" className="text-sm font-semibold text-foreground">
                {t(EFFORT_LABEL[effort])}
              </span>
            </div>
            <div className={clsx(styles.effortSlider, 'mt-2')} data-active={effort !== 'off'}>
              <Slider
                data-testid="reasoning-slider"
                value={[effortIndex]}
                min={0}
                max={REASONING_EFFORTS.length - 1}
                step={1}
                disabled={active === null}
                thumbLabel={t('reasoningEffort')}
                valueText={(value) =>
                  t(EFFORT_LABEL[REASONING_EFFORTS[value] ?? DEFAULT_REASONING_EFFORT])
                }
                onValueChange={(next) => {
                  const value = Array.isArray(next) ? next[0] : next
                  const level = value === undefined ? undefined : REASONING_EFFORTS[value]
                  if (active !== null && level !== undefined) {
                    setProfileReasoningEffort(active.profile.id, level)
                  }
                }}
              />
            </div>
            <div className="mt-1 flex justify-between text-xs text-muted-foreground" aria-hidden="true">
              <span>{t('reasoningEffortOff')}</span>
              <span>{t('reasoningEffortHigh')}</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t('reasoningEffortHint')}</p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}