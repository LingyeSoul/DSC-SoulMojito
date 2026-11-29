/**
 * Regex script layers over text, one helper per place ST applies them. The
 * executor is the vendored one; this module only decides which scripts form a
 * layer and turns its skip warnings into request warnings.
 */

import type { RegexScriptIR } from '@dsh-soulmojito/format'
import { RegexPlacement } from '@dsh-soulmojito/format'
import type { RegexApplyDeps, RegexScriptWarning } from '@dsh-soulmojito/script'
import { applyRegexScript, applyRegexScripts } from '@dsh-soulmojito/script'

/** AI_OUTPUT scripts that change only what the model sees, never the stored text. */
export const promptOnlyScripts = (scripts: readonly RegexScriptIR[]): readonly RegexScriptIR[] =>
  scripts.filter((script) => script.promptOnly && !script.markdownOnly)

/** AI_OUTPUT scripts that change the stored text. */
export const saveScripts = (scripts: readonly RegexScriptIR[]): readonly RegexScriptIR[] =>
  scripts.filter((script) => !script.promptOnly && !script.markdownOnly)

/** AI_OUTPUT scripts that change only what the transcript displays. */
export const displayScripts = (scripts: readonly RegexScriptIR[]): readonly RegexScriptIR[] =>
  scripts.filter((script) => script.markdownOnly && !script.disabled)

export const regexWarningMessage = (warning: RegexScriptWarning): string =>
  `Regex script "${warning.scriptName}" was skipped (${warning.code}: ${warning.detail})`

/** Collects the scripts the executor skipped, so a caller can report them without threading a callback through its own API. */
export interface WarningSink {
  readonly onWarning: (warning: RegexScriptWarning) => void
  readonly messages: () => readonly string[]
}

export const createWarningSink = (): WarningSink => {
  const collected: string[] = []
  return {
    onWarning: (warning) => {
      collected.push(regexWarningMessage(warning))
    },
    messages: () => collected,
  }
}

/** Executor options: macro expansion for `substituteRegex` scripts, plus a sink for skipped scripts. */
export const regexDeps = (expand: ((text: string) => string) | null, sink: WarningSink): RegexApplyDeps => ({
  onWarning: sink.onWarning,
  ...(expand === null ? {} : { expand }),
})

/** Applies one placement layer; `depth: null` skips the per-message depth filter. */
export const runRegexLayer = (
  text: string,
  scripts: readonly RegexScriptIR[],
  placement: number,
  deps: RegexApplyDeps,
  depth: number | null
): string => applyRegexScripts(text, [...scripts], placement, deps, depth === null ? {} : { depth })

/** Applies the one script a `/regex` command names, at the SLASH_COMMAND placement only. */
export const runSlashRegex = (text: string, script: RegexScriptIR, deps: RegexApplyDeps): string =>
  applyRegexScript(text, script, RegexPlacement.SLASH_COMMAND, deps) ?? text
