import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import type { Session } from '@sand/chats/contract'
import type { ProjectAgents, ProjectAgentSummary } from '@sand/projects/contract'
import type { SendResult, TurnInfo, Turns } from '@sand/turns-contract/contract'
import type { Change, Watch, Watches } from '@sand/watches/contract'
import { checkLoop } from '../src/loop'
import { schema } from '../src/schema'
import { openPauseStore } from '../src/state'
import { OWNER } from '../src/view'
import { wakeProjectAgent } from '../src/wake'

const makeWatch = (overrides: Partial<Watch> = {}): Watch => ({
  id: 'watch-1',
  owner: OWNER,
  subject: 'team-1',
  kind: 'folder',
  input: { path: '/tmp/repo' },
  label: 'Watch repo',
  data: { instructions: 'Inspect new commits' },
  target: '/tmp/repo',
  created: 1,
  ...overrides,
})

const sampleChanges: Change[] = [{ at: 1000, from: 'folder', summary: 'Updated schema.sql' }]

describe('project-watches', () => {
  test('checks pause state and projectAgents.held before waking', async () => {
    let held = false
    let watchPaused = false
    const sent: Array<{ sessionId: string; prompt: string }> = []

    const agents = {
      held: () => held,
      summary: () =>
        ({
          id: 'team-1',
          projectId: 'proj-a',
          role: 'team',
          name: 'Backend Team',
          domain: 'src/api',
          paused: held,
          hold: held ? 'paused' : undefined,
          caps: {},
          status: held ? 'paused' : 'idle',
          spent: 0,
          workers: 0,
          created: 1,
          updated: 1,
        }) satisfies ProjectAgentSummary,
      jobs: () => [],
    } as unknown as ProjectAgents

    const turns = {
      send: async (session: Session, input: { prompt: string }): Promise<SendResult> => {
        sent.push({ sessionId: session.id, prompt: input.prompt })
        return { disposition: 'started', turn: 'turn-1' }
      },
      follow: async () => ({ id: 'turn-1', status: 'completed' }) as TurnInfo,
    } as unknown as Turns

    const handler = wakeProjectAgent({
      turns,
      agents,
      chat: id => ({ id, owner: 'project' }) as unknown as Session,
      paused: () => watchPaused,
    })

    watchPaused = true
    expect(await handler(makeWatch(), sampleChanges, new AbortController().signal)).toBe('done')
    expect(sent).toHaveLength(0)

    watchPaused = false
    held = true
    await expect(handler(makeWatch(), sampleChanges, new AbortController().signal)).rejects.toThrow(
      'Waiting: Backend Team is paused',
    )
    expect(sent).toHaveLength(0)

    held = false
    expect(await handler(makeWatch(), sampleChanges, new AbortController().signal)).toBe('done')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.prompt).toContain('Updated schema.sql')
  })

  test('blocks self-watches and mutual state watches', () => {
    const existing: Watch[] = [
      makeWatch({ id: 'w-a', subject: 'team-b', kind: 'project-state', input: { agentId: 'team-a' } }),
    ]
    const watches = {
      list: (_owner: string, subject?: string) => existing.filter(watch => !subject || watch.subject === subject),
    } as unknown as Watches

    expect(() => checkLoop(watches, { subject: 'team-a', kind: 'project-state', input: { agentId: 'team-a' } })).toThrow(
      "can't watch its own state",
    )
    expect(() => checkLoop(watches, { subject: 'team-a', kind: 'project-state', input: { agentId: 'team-b' } })).toThrow(
      'wake both in a loop',
    )
    expect(() => checkLoop(watches, { subject: 'team-a', kind: 'folder', input: { path: '/tmp/repo' } })).not.toThrow()
  })

  test('persists watch pause state in SQLite', () => {
    const db = new Database(':memory:', { strict: true })
    for (const statements of schema) {
      for (const statement of statements) db.exec(statement)
    }
    const store = openPauseStore(db)

    expect(store.paused('watch-1')).toBe(false)
    store.setPaused('watch-1', true)
    expect(store.paused('watch-1')).toBe(true)
    store.setPaused('watch-1', false)
    expect(store.paused('watch-1')).toBe(false)
    store.setPaused('watch-2', true)
    store.forget('watch-2')
    expect(store.paused('watch-2')).toBe(false)
  })
})
