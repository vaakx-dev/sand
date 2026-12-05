import type { ProjectAgentStatus, ProjectAgentSummary } from '@sand/projects/contract'
import { describe, expect, test } from 'bun:test'
import { rollupProject, teamSummary } from '../src/web/status'

const agent = (id: string, role: 'lead' | 'team', status: ProjectAgentStatus, workers = 0): ProjectAgentSummary => ({
  id,
  projectId: 'proj-kestrel',
  role,
  name: id,
  domain: '',
  paused: status === 'paused',
  caps: {},
  created: 0,
  updated: 0,
  status,
  spent: 0,
  workers,
})

describe('teamSummary', () => {
  test('formats empty and mixed team lead states in priority order', () => {
    expect(teamSummary([])).toBe('None')
    expect(teamSummary([agent('billing', 'team', 'working'), agent('search', 'team', 'idle')])).toBe('1 working · 1 idle')
    expect(
      teamSummary([
        agent('billing', 'team', 'working'),
        agent('search', 'team', 'waiting'),
        agent('sync', 'team', 'limited'),
        agent('ops', 'team', 'paused'),
        agent('docs', 'team', 'idle'),
      ]),
    ).toBe('1 working · 2 waiting · 1 idle · 1 paused')
  })
})

describe('rollupProject', () => {
  test('surfaces waiting over working and falls back to team lead count when idle', () => {
    expect(rollupProject([agent('lead', 'lead', 'idle'), agent('billing', 'team', 'idle'), agent('search', 'team', 'idle')])).toEqual({
      detail: '2 team leads',
      workers: 0,
    })
    expect(rollupProject([agent('lead', 'lead', 'working'), agent('billing', 'team', 'waiting', 2)])).toEqual({
      status: 'waiting',
      detail: '2 workers',
      workers: 2,
    })
  })
})
