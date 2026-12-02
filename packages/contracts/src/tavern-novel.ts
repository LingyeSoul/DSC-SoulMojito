/**
 * AgentNovel (browser edition): one outline plan and committed prose units.
 * The panel drives planning and unit writing; prose is committed only after a
 * successful generation, never edited in place.
 */

import type { AgentProvider } from './index.js'

export type NovelStatus = 'planning' | 'writing' | 'completed'

export interface NovelScenePlanView {
  readonly sceneId: string
  readonly goal: string
  readonly participants: readonly string[]
  readonly timeLocation: string
  readonly conflict: string
  readonly expectedChange: string
}

export interface NovelChapterPlanView {
  readonly chapterId: string
  readonly order: number
  readonly title: string
  readonly purpose: string
  readonly scenes: readonly NovelScenePlanView[]
}

export interface NovelOutlineView {
  readonly story: string
  readonly chapters: readonly NovelChapterPlanView[]
}

export interface NovelCommitView {
  readonly commitId: string
  readonly chapterId: string
  readonly sceneId: string
  readonly paragraphs: readonly string[]
  readonly committedAt: string
  readonly model: string | null
}

export interface NovelSummaryView {
  readonly id: string
  readonly title: string
  readonly premise: string
  readonly style: string
  readonly status: NovelStatus
  readonly createdAt: string
  readonly updatedAt: string
  readonly chapterCount: number
  readonly sceneCount: number
  readonly committedScenes: number
  readonly committedCharacters: number
}

/** A generated replacement for one committed scene; it is not applied until approved. */
export interface NovelRevisionView {
  readonly sceneId: string
  readonly instructions: string
  readonly paragraphs: readonly string[]
  readonly createdAt: string
  readonly model: string | null
}

export type NovelRunStatus = 'idle' | 'running' | 'paused' | 'completed' | 'failed'

export interface NovelRunView {
  readonly status: NovelRunStatus
  readonly currentUnitId: string | null
  readonly error: string | null
  readonly startedAt: string | null
  readonly updatedAt: string
}

export interface NovelUnitView {
  readonly unitId: string
  readonly chapterId: string
  readonly sceneId: string
  readonly goal: string
  readonly state: 'prepared' | 'claimed' | 'completed'
  readonly attempts: number
  /** Writer-subagent dispatches for this unit; capped by the author tool. */
  readonly writerDispatches: number
  readonly lastError: string | null
}

export interface NovelCanonEntryView {
  readonly id: string
  readonly text: string
  readonly sourceNovelId: string
  readonly sourceTitle: string
  readonly createdAt: string
}

export interface NovelCanonConflictView {
  readonly entryId: string
  readonly sourceNovelId: string
  readonly sourceTitle: string
  readonly text: string
  readonly reason: string
}

export interface NovelCanonProposalFactView {
  readonly id: string
  readonly text: string
  readonly sources: readonly string[]
  readonly conflicts: readonly NovelCanonConflictView[]
}

export interface NovelCanonProposalView {
  readonly facts: readonly NovelCanonProposalFactView[]
  readonly createdAt: string
  readonly model: string | null
}

export interface NovelDetailView extends NovelSummaryView {
  readonly outline: NovelOutlineView
  readonly commits: readonly NovelCommitView[]
  readonly units: readonly NovelUnitView[]
  readonly run: NovelRunView
  readonly pendingRevision: NovelRevisionView | null
  /** Canon facts merged from other novels; never auto-written back to the source. */
  readonly canon: readonly NovelCanonEntryView[]
  /** Extracted facts awaiting approval; null when no extraction is pending. */
  readonly pendingCanon: NovelCanonProposalView | null
  /** Maximum writer-subagent drafts in one batch (1–4). */
  readonly writerConcurrency: number
}

export interface TavernNovelMethodMap {
  readonly 'novel.list': { readonly params: null; readonly result: readonly NovelSummaryView[] }
  /** Plans the outline with the model; a malformed plan is an error, never stored. */
  readonly 'novel.create': {
    readonly params: {
      readonly title: string
      readonly premise: string
      readonly style: string
      readonly chapterCount: number
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  readonly 'novel.read': { readonly params: { readonly id: string }; readonly result: NovelDetailView }
  /** Writes the first uncommitted scene; a scene is committed only on success. */
  readonly 'novel.writeNext': {
    readonly params: {
      readonly id: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  /** Plans a continuation from an imported source text instead of a short premise. */
  readonly 'novel.importSource': {
    readonly params: {
      readonly title: string
      readonly sourceText: string
      readonly style: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  /** Proposes a revised version of one committed scene; the commit is untouched. */
  readonly 'novel.reviseScene': {
    readonly params: {
      readonly id: string
      readonly sceneId: string
      readonly instructions: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  /** Starts the background unit scheduler; it returns before the first unit finishes. */
  readonly 'novel.schedule': {
    readonly params: {
      readonly id: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  readonly 'novel.pause': { readonly params: { readonly id: string }; readonly result: NovelDetailView }
  readonly 'novel.setConcurrency': {
    readonly params: { readonly id: string; readonly concurrency: number }
    readonly result: NovelDetailView
  }
  /** Merges the source novel's outline/canon facts into the target canon; idempotent by text. */
  readonly 'novel.canonMerge': {
    readonly params: { readonly id: string; readonly sourceId: string }
    readonly result: NovelDetailView
  }
  readonly 'novel.canonRemove': {
    readonly params: { readonly id: string; readonly entryId: string }
    readonly result: NovelDetailView
  }
  /** Extracts canon facts from committed prose and stores them with conflict annotations. */
  readonly 'novel.canonExtract': {
    readonly params: {
      readonly id: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  /** Applies selected extracted facts; conflicts are not special-cased here. */
  readonly 'novel.canonApply': {
    readonly params: { readonly id: string; readonly factIds: readonly string[] }
    readonly result: NovelDetailView
  }
  readonly 'novel.canonDiscard': { readonly params: { readonly id: string }; readonly result: NovelDetailView }
  readonly 'novel.resume': {
    readonly params: {
      readonly id: string
      readonly provider: AgentProvider
      readonly maxResponseTokens: number
    }
    readonly result: NovelDetailView
  }
  readonly 'novel.stop': { readonly params: { readonly id: string }; readonly result: NovelDetailView }
  readonly 'novel.applyRevision': { readonly params: { readonly id: string }; readonly result: NovelDetailView }
  readonly 'novel.discardRevision': { readonly params: { readonly id: string }; readonly result: NovelDetailView }
  readonly 'novel.delete': { readonly params: { readonly id: string }; readonly result: null }
}