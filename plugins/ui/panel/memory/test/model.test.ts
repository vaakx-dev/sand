import type { Entry } from '@sand/memory/contract'
import { describe, expect, test } from 'bun:test'
import { matchesQuery, reviewEntriesOf, reviewReason, sectionsOf, topicsOf } from '../src/model'

const entry = (overrides: Partial<Entry> & Pick<Entry, 'id' | 'topic' | 'text'>): Entry => ({
  kind: 'observation',
  source: 'user',
  created: 1_700_000_000_000,
  updated: 1_700_000_000_000,
  verifiedAt: 1_700_000_000_000,
  ttlDays: null,
  supersedes: null,
  conflicts: null,
  status: 'active',
  trigger: null,
  tasks: [],
  ...overrides,
})

describe('memory note model', () => {
  test('classifies review reasons with conflict precedence and recheck for stale entries', () => {
    expect(reviewReason(entry({ id: 'a1b2c3d4', topic: 'Goals', text: 'Keep latency low' }))).toBeUndefined()
    expect(reviewReason(entry({ id: 'a1b2c3d5', topic: 'Release', text: 'Flag EU VAT', status: 'candidate' }))).toEqual({
      label: 'New',
      tone: 'accent',
      keepAction: 'keep',
    })
    expect(reviewReason(entry({ id: 'a1b2c3d6', topic: 'Decisions', text: 'Daily CSV export', status: 'stale' }))).toEqual({
      label: 'Stale',
      tone: 'warning',
      keepAction: 'recheck',
    })
    expect(
      reviewReason(entry({ id: 'a1b2c3d7', topic: 'Decisions', text: 'Conflicting export', status: 'stale', conflicts: 'a1b2c3d6' })),
    ).toEqual({
      label: 'Conflicts',
      tone: 'warning',
      keepAction: 'keep',
    })
  })

  test('groups active entries by first-seen topic and separates review items', () => {
    const entries = [
      entry({ id: '00000001', topic: 'Goals', text: 'Cut p95 latency under 200ms' }),
      entry({ id: '00000002', topic: 'Architecture', text: 'Postgres primary; Redis locks' }),
      entry({ id: '00000003', topic: 'Goals', text: 'Reach 99.95% reconciliation accuracy' }),
      entry({ id: '00000004', topic: 'Release', text: 'Feature-flag EU VAT', status: 'candidate' }),
      entry({ id: '00000005', topic: 'Decisions', text: 'Daily CSV export at 02:00 UTC', status: 'stale' }),
    ]

    expect(topicsOf(entries)).toEqual(['Goals', 'Architecture', 'Release', 'Decisions'])
    expect(sectionsOf(entries, '').map(section => [section.topic, section.entries.map(item => item.id)])).toEqual([
      ['Goals', ['00000001', '00000003']],
      ['Architecture', ['00000002']],
    ])
    expect(reviewEntriesOf(entries, '').map(item => item.id)).toEqual(['00000004', '00000005'])
  })

  test('filters both note sections and review items by text or topic case-insensitively', () => {
    const entries = [
      entry({ id: '00000001', topic: 'Goals', text: 'Cut p95 webhook latency' }),
      entry({ id: '00000002', topic: 'Architecture', text: 'Search index rebuilds on read replica' }),
      entry({ id: '00000003', topic: 'Release', text: 'Feature-flag EU VAT', status: 'candidate' }),
    ]

    expect(matchesQuery(entries[0]!, '   ')).toBe(true)
    expect(sectionsOf(entries, 'REPLICA').map(section => section.topic)).toEqual(['Architecture'])
    expect(sectionsOf(entries, 'goals').map(section => section.topic)).toEqual(['Goals'])
    expect(reviewEntriesOf(entries, 'release').map(item => item.id)).toEqual(['00000003'])
    expect(reviewEntriesOf(entries, 'redis')).toEqual([])
  })
})
