import type { ScheduleItem } from '@sand/agent-schedule/contract'
import type { AgentSummary } from '@sand/agents/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import type { Parts } from '../src/web/parts'

const { document, window } = parseHTML('<html><body></body></html>')

let internalsBlock: typeof import('../src/web/profile/internals').internalsBlock
let schedulesBlock: typeof import('../src/web/profile/schedules').schedulesBlock
let mount: typeof import('@vaakx-dev/vrui').mount
let sig: typeof import('@vaakx-dev/vrui').sig
let kit: typeof import('../../../look/kit/src/kit').kit

beforeAll(async () => {
  Object.assign(globalThis, {
    document,
    window,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    DocumentFragment: window.DocumentFragment,
    Comment: window.Comment,
    Text: window.Text,
  })
  const vrui = await import('@vaakx-dev/vrui')
  mount = vrui.mount
  sig = vrui.sig
  kit = (await import('../../../look/kit/src/kit')).kit
  internalsBlock = (await import('../src/web/profile/internals')).internalsBlock
  schedulesBlock = (await import('../src/web/profile/schedules')).schedulesBlock
})

afterAll(() => {
  for (const name of ['document', 'window', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'DocumentFragment', 'Comment', 'Text']) {
    Reflect.deleteProperty(globalThis, name)
  }
})

function childAgent(overrides: Partial<AgentSummary> = {}): AgentSummary {
  return {
    id: 'internal-1',
    role: 'internal',
    parent: 'project-1',
    name: 'Web UI',
    initial: 'W',
    color: 'sky',
    computer: 'this-pc',
    folders: [],
    paused: false,
    budget: null,
    model: null,
    effort: null,
    speed: null,
    turnsPerHour: null,
    turnsPerDay: null,
    tokensPerHour: null,
    tokensPerDay: null,
    created: 1,
    updated: 1,
    spent: 0,
    spentOwn: 0,
    status: 'idle',
    talked: 1,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
    ...overrides,
  }
}

function fakeParts(children: () => AgentSummary[], schedules: () => ScheduleItem[]): Parts {
  return {
    ctx: { kit },
    store: {
      children: () => children(),
      schedules: { list: () => schedules() },
    },
    open: () => {},
    create: () => {},
    toasts: { attempt: async () => undefined },
  } as unknown as Parts
}

test('Internal agents rows mount bot face avatars instead of stringified elements', () => {
  const children = sig<AgentSummary[]>([
    childAgent({ id: 'a1', name: 'Web UI', color: 'sky', status: 'idle' }),
    childAgent({ id: 'a2', name: 'Core & Platform', color: 'green', status: 'working' }),
  ])
  const host = document.createElement('div')
  mount(host, {}, internalsBlock(fakeParts(() => children.get(), () => []), 'project-1', () => 'project', () => {}))

  expect(host.textContent).not.toContain('[object HTML')
  expect(host.textContent).toContain('Web UI')
  expect(host.textContent).toContain('Core & Platform')
  const buttons = host.querySelectorAll('button[data-part], button')
  const rowSvgs = [...buttons].filter(button => button.textContent?.includes('Web UI') || button.textContent?.includes('Core & Platform')).map(button => button.querySelector('svg'))
  expect(rowSvgs).toHaveLength(2)
  expect(rowSvgs.every(Boolean)).toBe(true)

  children.set([childAgent({ id: 'a1', name: 'Web UI', color: 'orange', status: 'working' })])
  expect(host.textContent).not.toContain('[object HTML')
  const updatedButton = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('Web UI'))
  expect(updatedButton?.querySelector('svg')).toBeTruthy()
})

test('Schedules & watches rows mount leading icons instead of stringified elements', () => {
  const items = sig<ScheduleItem[]>([
    {
      id: 'sched-1',
      kind: 'routine',
      agentId: 'project-1',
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
      agentId: 'project-1',
      name: 'PR watch',
      instructions: 'Review new PRs',
      paused: false,
      watchKind: 'github',
      watchKindLabel: 'GitHub',
      target: 'org/repo',
      created: 2,
    },
  ])
  const host = document.createElement('div')
  mount(host, {}, schedulesBlock(fakeParts(() => [], () => items.get()), 'project-1'))

  expect(host.textContent).not.toContain('[object HTML')
  expect(host.textContent).toContain('Morning check-in')
  expect(host.textContent).toContain('PR watch')
  const rows = [...host.querySelectorAll('button')].filter(button => button.textContent?.includes('Morning check-in') || button.textContent?.includes('PR watch'))
  expect(rows).toHaveLength(2)
  expect(rows.every(row => row.querySelector('svg') !== null)).toBe(true)
})
