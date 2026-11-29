import { create } from 'zustand'

/** Unsent text per chat, kept in memory for this page; null is the draft of a chat that does not exist yet. */
export const useDrafts = create<{ drafts: Map<string | null, string> }>(() => ({ drafts: new Map() }))

export const getDraft = (sessionId: string | null): string =>
  useDrafts.getState().drafts.get(sessionId) ?? ''

export const setDraftText = (sessionId: string | null, text: string): void => {
  useDrafts.setState((state) => {
    const drafts = new Map(state.drafts)
    if (text === '') {
      drafts.delete(sessionId)
    } else {
      drafts.set(sessionId, text)
    }
    return { drafts }
  })
}

export const useDraft = (sessionId: string | null): string =>
  useDrafts((state) => state.drafts.get(sessionId) ?? '')
