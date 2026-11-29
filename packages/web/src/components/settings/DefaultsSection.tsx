import { useTranslate } from '../../i18n/index.js'
import { patchSettings, useChatStore } from '../../services/chat/store.js'
import { NumberField } from '../base/NumberField.js'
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
      <TokenLengthField
        value={settings.defaultContextTokens}
        onCommit={(value) => value === null ? false : patchSettings({ defaultContextTokens: value })}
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
        onCommit={(value) => value === null ? false : patchSettings({ defaultResponseTokens: value })}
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
      <Toggle
        checked={settings.defaultAgentMode}
        onChange={(defaultAgentMode) => void patchSettings({ defaultAgentMode })}
        label={t('defaultsAgentMode')}
        description={t('defaultsAgentModeHint')}
        disabled={false}
        testId="setting-default-agent-mode"
      />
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
        onChange={(value) => void patchSettings({ worldInfo: { ...world, scanDepth: value ?? world.scanDepth } })}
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
          void patchSettings({ worldInfo: { ...world, budgetPercent: value ?? world.budgetPercent } })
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
