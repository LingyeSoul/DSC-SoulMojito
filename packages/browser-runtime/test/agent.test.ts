import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '@dsc/contracts'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { startAgentRun } from '../src/agent/runner.js'

describe('agent runner', () => {
  it('streams three faux tool calls and finishes', async () => {
    const fs = createMemoryFs()
    await fs.mkdir('probe/agent')
    const writer = createAtomicWriter({
      fs,
      lockManager: createMemoryLockManager(),
      tabId: 'agent-test',
    })
    const events: AgentEvent[] = []
    const handle = startAgentRun({
      runId: 'run-test',
      prompt: 'use tools',
      provider: { kind: 'faux', scenario: 'tools' },
      canonicalContext: {
        characterName: 'Test Oracle',
        persona: 'Synthetic persona.',
        worldInfo: 'Synthetic world.',
        instructions: 'Use tools.',
      },
      fs,
      writer,
      basePath: 'probe',
      emit: (event) => events.push(event),
    })
    await handle.done

    const starts = events.filter(
      (event) => event.type === 'tool.execution' && event.phase === 'start'
    )
    const ends = events.filter(
      (event) => event.type === 'tool.execution' && event.phase === 'end'
    )
    expect(starts).toHaveLength(3)
    expect(ends).toHaveLength(3)
    expect(ends.every((event) => event.type === 'tool.execution' && event.isError === false)).toBe(true)
    expect(new TextDecoder().decode(await fs.readFile('probe/agent/faux.txt'))).toBe(
      'hello from faux tools'
    )
    expect(events.some((event) => event.type === 'agent.context')).toBe(true)
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'agent.finished', text: 'faux tool loop complete' })
    )
  })
})