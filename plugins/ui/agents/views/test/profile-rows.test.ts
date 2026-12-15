import { mount } from './mount'
import { sig } from '@sand/reactive'
import type { ScheduleItem } from '@sand/agent-schedule/contract'
import { beforeAll, expect, test } from 'bun:test'
import type { Parts } from '../src/web/parts'

let schedulesBlock: typeof import('../src/web/schedules').schedulesBlock
let kit: typeof import('../../../look/kit/src/kit').kit

beforeAll(async () => {
  kit = (await import('../../../look/kit/src/kit')).kit
  schedulesBlock = (await import('../src/web/schedules')).schedulesBlock
})

function fakeParts(schedules: () => ScheduleItem[]): Parts {
  return {
    ctx: { kit },
    store: {
      schedules: { list: () => schedules() },
    },
    open: () => {},
    create: () => {},
    toasts: { attempt: async () => undefined },
  } as unknown as Parts
}

test('Schedules & watches rows mount leading icons instead of stringified elements', () => {
  const items = sig<ScheduleItem[]>([
    {
      id: 'sched-1',
      kind: 'routine',
      agentId: 'bot-1',
      name: 'Morning check-in',
      instructions: 'Check build health',
      paused: false,
      when: { kind: 'cron', cron: '0 9 * * 1-5', zone: 'UTC' },
      missed: 'skip',
      created: 1,
    },
    {
      id: 'sched-2',
      kind: 'watch',
      agentId: 'bot-1',
      name: 'PR watch',
      instructions: 'Review new PRs',
      paused: false,
      watchKind: 'github',
      watchKindLabel: 'GitHub',
      target: 'org/repo',
      created: 2,
    },
  ])
  const host = mount(schedulesBlock(
      fakeParts(() => items.get()),
      'bot-1',
    ),
  )

  expect(host.textContent).not.toContain('[object HTML')
  expect(host.textContent).toContain('Morning check-in')
  expect(host.textContent).toContain('PR watch')
  const rows = [...host.querySelectorAll('button')].filter(button => button.textContent?.includes('Morning check-in') || button.textContent?.includes('PR watch'))
  expect(rows).toHaveLength(2)
  expect(rows.every(row => row.querySelector('svg') !== null)).toBe(true)
})
