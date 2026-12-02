import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { buildIframeScript } from '@dsh-soulmojito/jsr/client'
import type { CharacterScriptsView, CharacterScriptView } from '@dsc/contracts'
import {
  cspMeta,
  deferredHelperLibraryTags,
  deferredScriptQueueTag,
  deferredScriptRunnerTag,
  localStorageIframeSource,
  serializeFrontendStorageSeed,
} from './frontend.js'
import { indexedDbIframeSource } from './frontend-idb.js'
import { buildTemplateEvaluatorScript } from '../template/evaluator.js'

interface ScriptNode {
  readonly id?: unknown
  readonly name?: unknown
  readonly content?: unknown
  readonly info?: unknown
  readonly enabled?: unknown
  readonly type?: unknown
  readonly scripts?: unknown
}


const asRecord = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null

const walk = (nodes: readonly unknown[], includeDisabled: boolean): CharacterScriptView[] => {
  const scripts: CharacterScriptView[] = []
  for (const raw of nodes) {
    const node = asRecord(raw) as ScriptNode | null
    if (node === null) {
      continue
    }
    if (node.type === 'folder') {
      if (Array.isArray(node.scripts)) {
        scripts.push(...walk(node.scripts, includeDisabled))
      }
      continue
    }
    if (node.type !== 'script') {
      continue
    }
    const content = text(node.content)
    if (content === null) {
      continue
    }
    const enabled = node.enabled !== false
    if (!enabled && !includeDisabled) {
      continue
    }
    scripts.push({
      id: text(node.id) ?? `script-${scripts.length}`,
      name: text(node.name) ?? `script-${scripts.length}`,
      content,
      info: text(node.info) ?? '',
      enabled,
    })
  }
  return scripts
}


/** Reads the JSR card script tree; folders are flattened and disabled nodes are optional. */
export const collectCardScripts = (
  card: CharacterCardIR,
  includeDisabled: boolean
): CharacterScriptsView => {
  const helper = asRecord(card.data.extensions['tavern_helper'])
  const nodes = helper !== null && Array.isArray(helper['scripts']) ? helper['scripts'] : []
  const linkedWorld = text(card.data.extensions['world'])
  const world = linkedWorld ?? text(card.data.characterBook?.name) ?? null
  return { world, scripts: walk(nodes, includeDisabled) }
}

/**
 * Static `import`/`export` syntax only parses in a module script; JSR runs every
 * card script as a module, so a script that declares one must not fall back to
 * a classic script. Dynamic `import()` stays classic-compatible.
 */
const NEEDS_MODULE_SCRIPT =
  /(?:^|[\n;}])\s*(?:import\s+(?:['"{*]|[\w$]+\s*(?:,|\bfrom\b))|import\s*\.\s*meta\b|export\s+(?:default\b|const\b|let\b|var\b|function\b|class\b|async\b|\{|\*))/m

/** Builds a sandboxed srcdoc document for one JSR card script. */
export const buildCardScriptDocument = (
  script: CharacterScriptView,
  token: string,
  storageSeed: Readonly<Record<string, string>>
): string => {
  const prelude = buildIframeScript(
    token,
    -1,
    serializeFrontendStorageSeed(storageSeed),
    { localStorage: localStorageIframeSource(), indexedDb: indexedDbIframeSource() },
    { scriptId: script.id, scriptName: script.name, scriptInfo: script.info }
  )
  const body = script.content.replace(/<\/script/gi, '<\\/script')
  const classic = `${deferredScriptQueueTag([body])}${deferredScriptRunnerTag()}`
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${cspMeta(false)}${deferredHelperLibraryTags()}</head>
<body><script>${prelude}</script><script>${buildTemplateEvaluatorScript(token)}</script><script>if (window.EjsTemplate) { window.EjsTemplate.getFeatures = function () { return { enabled: true, generate_enabled: true, generate_loader_enabled: false, inject_loader_enabled: false, render_enabled: true, render_loader_enabled: false, code_blocks_enabled: true, raw_message_evaluation_enabled: false, filter_message_enabled: false, depth_limit: 0, autosave_enabled: false, preload_worldinfo_enabled: false, with_context_disabled: true, debug_enabled: false, invert_enabled: false, compile_workers: false, sandbox: true }; }; }</script>${NEEDS_MODULE_SCRIPT.test(script.content) ? `<script type="module">${body}</script>` : classic}</body>
</html>`
}

