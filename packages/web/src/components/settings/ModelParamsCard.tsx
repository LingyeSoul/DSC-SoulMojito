import type { ProviderModel } from '../../services/provider.js'
import { DEFAULT_REASONING_OPTIONS } from '../../services/provider.js'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { IconTrash16 } from '../base/icons-extra.js'
import { IconButton } from '../base/IconButton.js'
import { REASONING_LABEL } from '../base/reasoningLabels.js'
import { Select, type SelectOption } from '../base/Select.js'
import { Toggle } from '../base/Toggle.js'
import styles from './Settings.module.css'

const TOKEN_FORMAT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

const formatTokens = (value: number): string => TOKEN_FORMAT.format(value).toUpperCase()

/** One selected model: its matched capabilities, with every value still editable. */
export const ModelParamsCard = ({
  model,
  rematching,
  onChange,
  onRemove,
  onRematch,
}: {
  readonly model: ProviderModel
  readonly rematching: boolean
  readonly onChange: (model: ProviderModel) => void
  readonly onRemove: (id: string) => void
  readonly onRematch: (id: string) => void
}) => {
  const t = useTranslate()
  const effortOptions: SelectOption<ProviderModel['reasoningEffort']>[] =
    model.reasoningOptions.map((level) => ({ value: level, label: t(REASONING_LABEL[level]) }))
  const context = model.contextWindow
  const output = model.maxOutputTokens

  return (
    <div className={styles.modelCard} data-testid={`model-selected-${model.id}`}>
      <div className={styles.modelCardHead}>
        <div className={styles.modelCardTitle}>
          <span className={styles.modelName}>{model.name}</span>
          {model.name === model.id ? null : (
            <span className={styles.modelId}>{model.id}</span>
          )}
        </div>
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconTrash16 />}
          tooltip={t('modelsRemove')}
          aria-label={t('modelsRemove')}
          data-testid={`model-remove-${model.id}`}
          onClick={() => onRemove(model.id)}
        />
      </div>
      <div className={styles.modelBadges}>
        <span className={styles.modelCatalog}>
          {model.catalogId === null
            ? t('modelsNotMatched')
            : t('modelsMatchedHint', { id: model.catalogId })}
        </span>
        {model.catalogId === null ? (
          <Button
            type="button"
            variant="outlined"
            size="s"
            block={false}
            data-testid={`model-rematch-${model.id}`}
            disabled={rematching}
            onClick={() => onRematch(model.id)}
          >
            {rematching ? t('modelsMatching') : t('modelsRematch')}
          </Button>
        ) : null}
      </div>
      <div className={styles.modelParams}>
        <Toggle
          checked={model.supportsImages}
          onChange={(supportsImages) => onChange({ ...model, supportsImages })}
          label={t('modelsSupportsImages')}
          description={null}
          disabled={false}
          testId={`model-image-${model.id}`}
        />
        <Toggle
          checked={model.supportsReasoning}
          onChange={(supportsReasoning) =>
            onChange({
              ...model,
              supportsReasoning,
              reasoningOptions:
                supportsReasoning && model.reasoningOptions.length <= 1
                  ? DEFAULT_REASONING_OPTIONS
                  : model.reasoningOptions,
              reasoningEffort: supportsReasoning ? model.reasoningEffort : 'off',
            })
          }
          label={t('modelsSupportsReasoning')}
          description={null}
          disabled={false}
          testId={`model-reasoning-${model.id}`}
        />
        {model.supportsReasoning && model.reasoningOptions.length > 1 ? (
          <div className={styles.modelEffort} data-testid={`model-effort-${model.id}`}>
            <span className={styles.modelEffortLabel}>{t('modelsReasoningEffort')}</span>
            <Select
              value={model.reasoningEffort}
              options={effortOptions}
              onChange={(reasoningEffort) => onChange({ ...model, reasoningEffort })}
              placeholder={t('modelsReasoningEffort')}
              ariaLabel={`${t('modelsReasoningEffort')}: ${model.name}`}
            />
          </div>
        ) : null}
      </div>
      {context !== null && output !== null ? (
        <p className={styles.modelMeta}>
          {t('modelsLimitsHint', {
            context: formatTokens(context),
            output: formatTokens(output),
          })}
        </p>
      ) : null}
      {model.supportsReasoning && model.reasoningOptions.length <= 1 ? (
        <p className={styles.modelMeta}>{t('modelsReasoningNoLevels')}</p>
      ) : null}
    </div>
  )
}