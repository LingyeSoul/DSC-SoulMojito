import { AGENT_HISTORY_ROUNDS_MAX, AGENT_TOOL_NAMES, type AgentToolName } from '@dsc/contracts'
import type { TranslationKey } from '../../i18n/index.js'
import { useTranslate } from '../../i18n/index.js'
import { patchSettings, useChatStore } from '../../services/chat/store.js'
import { NumberField } from '../base/NumberField.js'
import { Select } from '../base/Select.js'
import { TextField } from '../base/TextField.js'
import { TokenLengthField } from '../base/TokenLengthField.js'
import { Toggle } from '../base/Toggle.js'
import styles from './Settings.module.css'

const CONTEXT_TOKENS_MIN = 256
const RESPONSE_TOKENS_MIN = 1
const CONTEXT_TOKENS_MAX = 2_000_000
const RESPONSE_TOKENS_MAX = 131_072
const SCAN_DEPTH_MIN = 0
const SCAN_DEPTH_MAX = 100
const BUDGET_MIN = 1
const BUDGET_MAX = 100
const AGENT_TOOL_CALLS_MIN = 1
const AGENT_TOOL_CALLS_MAX = 64
const AGENT_HISTORY_ROUNDS_MIN = 0

const AGENT_TOOL_LABELS: Readonly<Record<AgentToolName, TranslationKey>> = {
  tavern_character_get: 'agentToolCharacter',
  tavern_lore_search: 'agentToolLore',
  tavern_history_search: 'agentToolHistory',
  variable_list: 'agentToolVariableList',
  variable_get: 'agentToolVariableGet',
  variable_set: 'agentToolVariableSet',
  memory_search: 'agentToolMemorySearch',
  memory_write: 'agentToolMemoryWrite',
  data_bank_search: 'agentToolDataBank',
  tavern_script_read: 'agentToolScriptRead',
  tavern_script_advance: 'agentToolScriptAdvance',
}

/** Defaults a chat uses when its preset sets no value of its own. */
export const DefaultsSection = () => {
  const t = useTranslate()
  const settings = useChatStore((state) => state.settings)
  if (settings === null) {
    return null
  }
  const world = settings.worldInfo

  return (
    <div className={styles.stack}>
      <h2 className={styles.sectionTitle}>{t('settingsSectionDefaults')}</h2>
      <TokenLengthField
        value={settings.defaultContextTokens}
        onCommit={(value) =>
          value === null ? false : patchSettings({ defaultContextTokens: value })
        }
        label={t('defaultsContextTokens')}
        hint={t('defaultsContextTokensHint')}
        error={null}
        min={CONTEXT_TOKENS_MIN}
        max={CONTEXT_TOKENS_MAX}
        disabled={false}
        testId="setting-context-tokens"
      />
      <TokenLengthField
        value={settings.defaultResponseTokens}
        onCommit={(value) =>
          value === null ? false : patchSettings({ defaultResponseTokens: value })
        }
        label={t('defaultsResponseTokens')}
        hint={t('defaultsResponseTokensHint')}
        error={null}
        min={RESPONSE_TOKENS_MIN}
        max={RESPONSE_TOKENS_MAX}
        disabled={false}
        testId="setting-response-tokens"
      />
      <hr className={styles.divider} />
      <Toggle
        checked={settings.streamReplies}
        onChange={(streamReplies) => void patchSettings({ streamReplies })}
        label={t('defaultsStream')}
        description={null}
        disabled={false}
        testId="setting-stream"
      />
      <hr className={styles.divider} />
      <h3 className={styles.inlineLabel}>{t('defaultsCompaction')}</h3>
      <NumberField
        value={settings.compaction.usageThresholdRatio}
        onChange={(value) =>
          void patchSettings({
            compaction: {
              ...settings.compaction,
              usageThresholdRatio: value ?? settings.compaction.usageThresholdRatio,
            },
          })
        }
        label={t('defaultsCompactionRatio')}
        hint={t('defaultsCompactionRatioHint')}
        error={null}
        min={0.05}
        max={1}
        step={0.05}
        disabled={false}
        testId="setting-compaction-ratio"
      />
      <NumberField
        value={settings.compaction.keepRecent}
        onChange={(value) =>
          void patchSettings({
            compaction: {
              ...settings.compaction,
              keepRecent: value ?? settings.compaction.keepRecent,
            },
          })
        }
        label={t('defaultsCompactionKeepRecent')}
        hint={null}
        error={null}
        min={1}
        max={500}
        step={1}
        disabled={false}
        testId="setting-compaction-keep-recent"
      />
      <NumberField
        value={settings.compaction.maxTokens}
        onChange={(value) =>
          void patchSettings({
            compaction: {
              ...settings.compaction,
              maxTokens: value ?? settings.compaction.maxTokens,
            },
          })
        }
        label={t('defaultsCompactionMaxTokens')}
        hint={null}
        error={null}
        min={1}
        max={8192}
        step={1}
        disabled={false}
        testId="setting-compaction-max-tokens"
      />
      <h3 className={styles.inlineLabel}>{t('defaultsMemoryEmbedding')}</h3>
      <p className={styles.inlineHint}>{t('defaultsMemoryEmbeddingHint')}</p>
      <Toggle
        checked={settings.memoryEmbedding.enabled}
        onChange={(enabled) => {
          if (enabled && settings.memoryEmbedding.model.trim() === '') {
            return
          }
          void patchSettings({ memoryEmbedding: { ...settings.memoryEmbedding, enabled } })
        }}
        label={t('defaultsMemoryEmbedding')}
        description={null}
        disabled={false}
        testId="setting-memory-embedding-enabled"
      />
      <TextField
        value={settings.memoryEmbedding.model}
        onChange={(model) => {
          if (settings.memoryEmbedding.enabled && model.trim() === '') {
            return
          }
          void patchSettings({ memoryEmbedding: { ...settings.memoryEmbedding, model } })
        }}
        label={t('defaultsMemoryEmbeddingModel')}
        hint={t('defaultsMemoryEmbeddingModelHint')}
        error={null}
        placeholder="text-embedding-3-small"
        type="text"
        name="memory-embedding-model"
        autoComplete="off"
        disabled={!settings.memoryEmbedding.enabled}
        testId="setting-memory-embedding-model"
        maxLength={200}
      />
      <Toggle
        checked={settings.cardScriptsAutoRun}
        onChange={(cardScriptsAutoRun) => void patchSettings({ cardScriptsAutoRun })}
        label={t('defaultsCardScriptsAutoRun')}
        description={t('defaultsCardScriptsAutoRunHint')}
        disabled={false}
        testId="setting-card-scripts-auto-run"
      />
      <section className={styles.trustGroup} data-testid="settings-execution-isolation">
        <div className={styles.trustHead}>
          <span className={styles.trustTitle}>{t('defaultsSandboxTitle')}</span>
          <span className={styles.trustBadge}>{t('defaultsSandboxBadge')}</span>
        </div>
        <p className={styles.trustHint}>{t('defaultsSandboxHint')}</p>
        <Toggle
          checked={settings.frontendExternalResources}
          onChange={(frontendExternalResources) =>
            void patchSettings({ frontendExternalResources })
          }
          label={t('defaultsFrontendExternalResources')}
          description={t('defaultsFrontendExternalResourcesHint')}
          disabled={false}
          testId="setting-frontend-external-resources"
        />
        <Toggle
          checked={settings.allowPresetTemplates}
          onChange={(allowPresetTemplates) => void patchSettings({ allowPresetTemplates })}
          label={t('defaultsPresetTemplates')}
          description={t('defaultsPresetTemplatesHint')}
          disabled={false}
          testId="setting-preset-templates"
        />
        <Toggle
          checked={settings.allowMvuRuleScripts}
          onChange={(allowMvuRuleScripts) => void patchSettings({ allowMvuRuleScripts })}
          label={t('defaultsMvuRuleScripts')}
          description={t('defaultsMvuRuleScriptsHint')}
          disabled={false}
          testId="setting-mvu-rule-scripts"
        />
        <Toggle
          checked={settings.allowMessageFrontendWrites}
          onChange={(allowMessageFrontendWrites) =>
            void patchSettings({ allowMessageFrontendWrites })
          }
          label={t('defaultsMessageFrontendWrites')}
          description={t('defaultsMessageFrontendWritesHint')}
          disabled={false}
          testId="setting-message-frontend-writes"
        />
      </section>
      <Toggle
        checked={settings.defaultAgentMode}
        onChange={(defaultAgentMode) => void patchSettings({ defaultAgentMode })}
        label={t('defaultsAgentMode')}
        description={t('defaultsAgentModeHint')}
        disabled={false}
        testId="setting-default-agent-mode"
      />
      <NumberField
        value={settings.agentMode.maxToolCalls}
        onChange={(value) =>
          void patchSettings({
            agentMode: {
              ...settings.agentMode,
              maxToolCalls: value ?? settings.agentMode.maxToolCalls,
            },
          })
        }
        label={t('defaultsAgentMaxToolCalls')}
        hint={t('defaultsAgentMaxToolCallsHint')}
        error={null}
        min={AGENT_TOOL_CALLS_MIN}
        max={AGENT_TOOL_CALLS_MAX}
        step={1}
        disabled={false}
        testId="setting-agent-max-tool-calls"
      />
      <NumberField
        value={settings.agentMode.historyRounds}
        onChange={(value) =>
          void patchSettings({
            agentMode: {
              ...settings.agentMode,
              historyRounds: value ?? settings.agentMode.historyRounds,
            },
          })
        }
        label={t('defaultsAgentHistoryRounds')}
        hint={t('defaultsAgentHistoryRoundsHint')}
        error={null}
        min={AGENT_HISTORY_ROUNDS_MIN}
        max={AGENT_HISTORY_ROUNDS_MAX}
        step={1}
        disabled={false}
        testId="setting-agent-history-rounds"
      />
      <Select
        value={settings.agentMode.toolExecution}
        options={[
          { value: 'sequential', label: t('defaultsAgentToolSequential') },
          { value: 'parallel', label: t('defaultsAgentToolParallel') },
        ]}
        onChange={(toolExecution) =>
          void patchSettings({ agentMode: { ...settings.agentMode, toolExecution } })
        }
        ariaLabel={t('defaultsAgentToolExecution')}
        testId="setting-agent-tool-execution"
      />
      <h3 className={styles.inlineLabel}>{t('defaultsAgentTools')}</h3>
      <p className={styles.inlineHint}>{t('defaultsAgentToolsHint')}</p>
      {AGENT_TOOL_NAMES.map((name) => {
        const enabled = settings.agentMode.tools.includes(name)
        return (
          <Toggle
            key={name}
            checked={enabled}
            onChange={(checked) => {
              const next = new Set(settings.agentMode.tools)
              if (checked) {
                next.add(name)
              } else {
                next.delete(name)
              }
              void patchSettings({
                agentMode: {
                  ...settings.agentMode,
                  tools: AGENT_TOOL_NAMES.filter((candidate) => next.has(candidate)),
                },
              })
            }}
            label={t(AGENT_TOOL_LABELS[name])}
            description={null}
            disabled={false}
            testId={`setting-agent-tool-${name}`}
          />
        )
      })}
      <hr className={styles.divider} />
      <h3 className={styles.inlineLabel}>{t('defaultsWorldInfo')}</h3>
      <Toggle
        checked={settings.worldFollowsCharacter}
        onChange={(worldFollowsCharacter) => void patchSettings({ worldFollowsCharacter })}
        label={t('defaultsWorldFollow')}
        description={t('defaultsWorldFollowHint')}
        disabled={false}
        testId="setting-world-follow"
      />
      <NumberField
        value={world.scanDepth}
        onChange={(value) =>
          void patchSettings({ worldInfo: { ...world, scanDepth: value ?? world.scanDepth } })
        }
        label={t('defaultsScanDepth')}
        hint={t('defaultsScanDepthHint')}
        error={null}
        min={SCAN_DEPTH_MIN}
        max={SCAN_DEPTH_MAX}
        step={1}
        disabled={false}
        testId="setting-scan-depth"
      />
      <NumberField
        value={world.budgetPercent}
        onChange={(value) =>
          void patchSettings({
            worldInfo: { ...world, budgetPercent: value ?? world.budgetPercent },
          })
        }
        label={t('defaultsBudgetPercent')}
        hint={null}
        error={null}
        min={BUDGET_MIN}
        max={BUDGET_MAX}
        step={1}
        disabled={false}
        testId="setting-budget-percent"
      />
      <Toggle
        checked={world.recursive}
        onChange={(recursive) => void patchSettings({ worldInfo: { ...world, recursive } })}
        label={t('defaultsRecursive')}
        description={t('defaultsRecursiveHint')}
        disabled={false}
        testId="setting-recursive"
      />
    </div>
  )
}
