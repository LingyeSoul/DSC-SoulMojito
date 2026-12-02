import clsx from 'clsx'
import { useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  activateModel,
  DEFAULT_REASONING_EFFORT,
  DEFAULT_REASONING_OPTIONS,
  setModelReasoningEffort,
  useProviders,
  type ActiveProvider,
  type ProviderModel,
  type ProviderProfile,
} from '../../services/provider.js'
import { requestManagementPanel } from '../panel/managementPanelEvent.js'
import { IconCheckOutline16, IconChevronRightOutline14, IconThinkOutline14 } from '../base/icons.js'
import { IconChevronDown16, IconSearch16, IconSparkles16, IconX16 } from '../base/icons-extra.js'
import { REASONING_LABEL } from '../base/reasoningLabels.js'
import { Input } from '../ui/input.js'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js'
import { Slider } from '../ui/slider.js'
import styles from './ModelPicker.module.css'

interface ModelRow {
  readonly profile: ProviderProfile
  readonly model: ProviderModel
}

/** The model chip of the composer: every saved model, its service and its reasoning control. */
export const ModelPicker = ({
  active,
  providerReady,
}: {
  readonly active: ActiveProvider | null
  readonly providerReady: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const profiles = useProviders((state) => state.profiles)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const rows: readonly ModelRow[] = profiles.flatMap((profile) =>
    profile.models.map((model) => ({ profile, model }))
  )
  const needle = query.trim().toLowerCase()
  const visible =
    needle === ''
      ? rows
      : rows.filter(
          ({ profile, model }) =>
            profile.name.toLowerCase().includes(needle) ||
            profile.baseUrl.toLowerCase().includes(needle) ||
            model.id.toLowerCase().includes(needle) ||
            model.name.toLowerCase().includes(needle)
        )
  const effort = active?.model.reasoningEffort ?? DEFAULT_REASONING_EFFORT
  const reasoningOptions = active?.model.reasoningOptions ?? DEFAULT_REASONING_OPTIONS
  const effortIndex = Math.max(0, reasoningOptions.indexOf(effort))
  const reasoningEnabled = active?.model.supportsReasoning === true && reasoningOptions.length > 1
  const reasoningHasNoLevels =
    active?.model.supportsReasoning === true && reasoningOptions.length <= 1
  const triggerLabel =
    active === null
      ? profiles.length === 0
        ? t(isMobile ? 'modelConnectShort' : 'modelConnect')
        : t('modelSelect')
      : providerReady
        ? active.model.name === active.model.id
          ? active.model.id
          : active.model.name
        : active.apiKey === ''
          ? t('modelApiKeyMissing')
          : t('modelMissing')

  const manage = (): void => {
    setQuery('')
    setOpen(false)
    requestManagementPanel('settingsModels')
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
        title={
          active === null
            ? profiles.length === 0
              ? t('modelConnect')
              : t('modelSelect')
            : `${active.profile.name} · ${active.model.id}`
        }
      >
        <span className={styles.triggerName}>{triggerLabel}</span>
        {active === null || effort === 'off' || !reasoningEnabled ? null : (
          <span className={styles.effortTag}>{t(REASONING_LABEL[effort])}</span>
        )}
        <IconChevronDown16 />
      </PopoverTrigger>
      <PopoverContent
        data-testid="model-picker-panel"
        side="top"
        align="start"
        sideOffset={6}
        className="glass-scope max-h-[min(70vh,560px)] w-[360px] max-w-[calc(100vw-1rem)] gap-0 overflow-hidden rounded-xl p-0"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-2">
          <span className="flex text-brand" aria-hidden="true">
            <IconSparkles16 />
          </span>
          <span className="text-sm font-semibold text-foreground">{t('modelPickerTitle')}</span>
          <span className="rounded-full bg-muted px-1.5 text-xs leading-[18px] text-muted-foreground">
            {rows.length}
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
          {active !== null && !providerReady && active.apiKey === '' ? (
            <div className="mx-4 mb-2 rounded-lg bg-secondary px-3 py-2 text-sm">
              <p className="m-0 text-muted-foreground">{t('modelServiceNeedsKey')}</p>
              <button
                type="button"
                className="mt-1.5 font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={manage}
              >
                {t('modelPickerManage')}
              </button>
            </div>
          ) : null}
          {rows.length === 0 ? (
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
            <div className="max-h-64 overflow-y-auto px-2 pb-2">
              {visible.map(({ profile, model }) => {
                const selected = model.id === active?.model.id && profile.id === active.profile.id
                return (
                  <button
                    key={`${profile.id}\u0000${model.id}`}
                    type="button"
                    data-testid="model-picker-option"
                    data-profile-id={profile.id}
                    data-model-id={model.id}
                    aria-pressed={selected}
                    className={clsx(
                      'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
                      selected && 'bg-accent'
                    )}
                    onClick={() => {
                      activateModel(profile.id, model.id)
                      setQuery('')
                      setOpen(false)
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {model.name === model.id ? model.id : model.name}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {model.name === model.id ? profile.name : `${model.id} · ${profile.name}`}
                      </span>
                    </span>
                    {model.supportsImages ? (
                      <span className={styles.capability}>{t('modelBadgeImages')}</span>
                    ) : null}
                    {model.supportsReasoning ? (
                      <span className={styles.capability}>{t('modelBadgeReasoning')}</span>
                    ) : null}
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
                {reasoningEnabled
                  ? t(REASONING_LABEL[effort])
                  : reasoningHasNoLevels
                    ? t('modelsReasoningNoLevels')
                    : t('modelPickerReasoningUnsupported')}
              </span>
            </div>
            <div
              className={clsx(styles.effortSlider, 'mt-2')}
              data-active={reasoningEnabled && effort !== 'off'}
            >
              <Slider
                data-testid="reasoning-slider"
                value={[effortIndex]}
                min={0}
                max={Math.max(0, reasoningOptions.length - 1)}
                step={1}
                disabled={active === null || !reasoningEnabled}
                thumbLabel={t('reasoningEffort')}
                valueText={(value) =>
                  t(REASONING_LABEL[reasoningOptions[value] ?? DEFAULT_REASONING_EFFORT])
                }
                onValueChange={(next) => {
                  const value = Array.isArray(next) ? next[0] : next
                  const level = value === undefined ? undefined : reasoningOptions[value]
                  if (active !== null && level !== undefined && active.model.supportsReasoning) {
                    setModelReasoningEffort(active.profile.id, active.model.id, level)
                  }
                }}
              />
            </div>
            <div
              className="mt-1 flex justify-between text-xs text-muted-foreground"
              aria-hidden="true"
            >
              <span>{t('reasoningEffortOff')}</span>
              <span>
                {reasoningOptions.length > 0
                  ? t(REASONING_LABEL[reasoningOptions[reasoningOptions.length - 1] ?? 'high'])
                  : t('reasoningEffortHigh')}
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {reasoningEnabled
                ? t('reasoningEffortHint')
                : reasoningHasNoLevels
                  ? t('modelsReasoningNoLevels')
                  : t('modelsReasoningUnsupportedHint')}
            </p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
