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

/** Puts text back into an empty box only: a message typed since the attempt is never overwritten. */
export const restoreDraftText = (sessionId: string | null, text: string): void => {
  useDrafts.setState((state) => {
    if ((state.drafts.get(sessionId) ?? '') !== '') {
      return state
    }
    const drafts = new Map(state.drafts)
    drafts.set(sessionId, text)
    return { drafts }
  })
}

/** The group member the composer asked to answer, by chat; null means the runtime chooses. */
export const useSpeakers = create<{ speakers: Map<string | null, string> }>(() => ({
  speakers: new Map(),
}))

export const getSpeaker = (sessionId: string | null): string =>
  useSpeakers.getState().speakers.get(sessionId) ?? ''

export const setSpeaker = (sessionId: string | null, member: string): void => {
  useSpeakers.setState((state) => {
    const speakers = new Map(state.speakers)
    if (member === '') {
      speakers.delete(sessionId)
    } else {
      speakers.set(sessionId, member)
    }
    return { speakers }
  })
}

export const useSpeaker = (sessionId: string | null): string =>
  useSpeakers((state) => state.speakers.get(sessionId) ?? '')

/** A closed chat starts again on Auto; the draft text itself is kept. */
export const clearSpeaker = (sessionId: string | null): void => {
  useSpeakers.setState((state) => {
    if (!state.speakers.has(sessionId)) {
      return state
    }
    const speakers = new Map(state.speakers)
    speakers.delete(sessionId)
    return { speakers }
  })
}
