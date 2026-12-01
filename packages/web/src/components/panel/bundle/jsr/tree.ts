import { isRecord } from '@dsc/contracts'

/**
 * Editable draft of one JSR script-tree node.
 *
 * The runtime stores raw ST/JSR nodes so unknown author fields survive a
 * round trip. The editor only owns the fields it understands and carries every
 * other key through untouched.
 */
export interface ScriptNodeDraft {
  readonly id: string
  readonly name: string
  readonly kind: 'script' | 'folder'
  readonly enabled: boolean
  readonly content: string
  readonly children: readonly ScriptNodeDraft[]
  /** Keys the editor does not model, preserved verbatim on save. */
  readonly rest: Readonly<Record<string, unknown>>
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Normalizes one stored node; missing fields take the shipped defaults. */
export const toScriptDraft = (value: unknown, fallbackId: string): ScriptNodeDraft | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, name, type, enabled, content, scripts, children, ...rest } = value
  const rawChildren = Array.isArray(scripts) ? scripts : Array.isArray(children) ? children : []
  const childDrafts: ScriptNodeDraft[] = []
  if (rawChildren.length > 0) {
    for (const child of rawChildren) {
      const draft = toScriptDraft(child, crypto.randomUUID())
      if (draft !== null) {
        childDrafts.push(draft)
      }
    }
  }
  return {
    id: typeof id === 'string' && id !== '' ? id : fallbackId,
    name: textOf(name),
    kind: type === 'folder' ? 'folder' : 'script',
    enabled: enabled !== false,
    content: textOf(content),
    children: childDrafts,
    rest,
  }
}

/** Reads a stored tree, dropping non-object entries instead of inventing nodes. */
export const toScriptDrafts = (nodes: readonly unknown[]): ScriptNodeDraft[] =>
  nodes.flatMap((node) => {
    const draft = toScriptDraft(node, crypto.randomUUID())
    return draft === null ? [] : [draft]
  })

/** Serializes a draft back to the raw node shape the runtime stores. */
export const toRawNode = (node: ScriptNodeDraft): Record<string, unknown> => ({
  ...node.rest,
  id: node.id,
  name: node.name,
  type: node.kind,
  enabled: node.enabled,
  content: node.content,
  ...(node.kind === 'folder' ? { scripts: node.children.map(toRawNode) } : {}),
})

const mapNodes = (
  nodes: readonly ScriptNodeDraft[],
  id: string,
  update: (node: ScriptNodeDraft) => ScriptNodeDraft
): ScriptNodeDraft[] =>
  nodes.map((node) => {
    if (node.id === id) {
      return update(node)
    }
    if (node.children.length === 0) {
      return node
    }
    const children = mapNodes(node.children, id, update)
    return children === node.children ? node : { ...node, children }
  })

/** Replaces one node by id, preserving sibling references when nothing under it changed. */
export const updateScriptNode = (
  nodes: readonly ScriptNodeDraft[],
  id: string,
  update: (node: ScriptNodeDraft) => ScriptNodeDraft
): ScriptNodeDraft[] => mapNodes(nodes, id, update)

/** Removes one node (and its subtree) by id. */
export const removeScriptNode = (
  nodes: readonly ScriptNodeDraft[],
  id: string
): ScriptNodeDraft[] =>
  nodes
    .filter((node) => node.id !== id)
    .map((node) =>
      node.children.length === 0 ? node : { ...node, children: removeScriptNode(node.children, id) }
    )

/** Appends a node under a folder, or at the root when `parentId` is null. */
export const appendScriptNode = (
  nodes: readonly ScriptNodeDraft[],
  parentId: string | null,
  node: ScriptNodeDraft
): ScriptNodeDraft[] => {
  if (parentId === null) {
    return [...nodes, node]
  }
  return mapNodes(nodes, parentId, (parent) =>
    parent.kind === 'folder' ? { ...parent, children: [...parent.children, node] } : parent
  )
}

/** Counts scripts in a stored tree without materializing editable drafts. */
export const countStoredScripts = (nodes: readonly unknown[]): number =>
  nodes.reduce<number>((total, node) => {
    if (!isRecord(node)) {
      return total
    }
    const rawChildren = Array.isArray(node.scripts)
      ? node.scripts
      : Array.isArray(node.children)
        ? node.children
        : []
    const children = countStoredScripts(rawChildren)
    return total + (node.type === 'folder' ? 0 : 1) + children
  }, 0)
