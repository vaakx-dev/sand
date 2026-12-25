import { flushSync } from 'react-dom'
import { mount } from './mount'
import { registerInScope, sig } from '@sand/reactive'
import { agentGet, agentUpdate, type AgentSummary } from '@sand/agents/contract'
import type { PanelTab, TasksSection } from '@sand/panel/contract'
import type { ClientDevServer, DevServerTarget, DevServers } from '@sand/dev-servers/contract'
import type { Inspector } from '@sand/inspector/contract'
import type { Jobs, WireJob } from '@sand/jobs/contract'
import type { Aside, Route, Shell, Subject } from '@sand/ui-shell/contract'
import { beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import type { PlanTabDeps } from '../../../panel/panel/src/plan/plan-tab'
import type { BotsContext } from '../src/web/context'
import type { Parts } from '../src/web/parts'

let collectActivity: typeof import('../src/web/profile/snapshot').collectActivity
let runningActivityView: typeof import('../src/web/profile/activity').runningActivityView
let agentEditor: typeof import('../src/web/profile/details').agentEditor
let kit: typeof import('../../../look/kit/src/kit').kit
let inspectorPlugin: typeof import('../../../inspector/inspector/src/index').default

beforeAll(async () => {
  kit = (await import('../../../look/kit/src/kit')).kit
  inspectorPlugin = (await import('../../../inspector/inspector/src/index')).default
  collectActivity = (await import('../src/web/profile/snapshot')).collectActivity
  runningActivityView = (await import('../src/web/profile/activity')).runningActivityView
  agentEditor = (await import('../src/web/profile/details')).agentEditor
})

function makeAgent(overrides: Partial<AgentSummary> & Pick<AgentSummary, 'id' | 'role' | 'name'>): AgentSummary {
  return {
    initial: overrides.name.slice(0, 1).toUpperCase(),
    color: 'amber',
    computer: 'this-pc',
    folders: [],
    paused: false,
    budget: null,
    model: null,
    effort: null,
    speed: null,
    created: 1,
    updated: 1,
    spent: 0,
    spentOwn: 0,
    status: 'idle',
    talked: 0,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
    ...overrides,
  } as AgentSummary
}

test('collectActivity rolls up descendant servers and jobs and filters out idle subagents', () => {
  const root = makeAgent({ id: 'bot-1', role: 'bot', name: 'Acme App', status: 'idle' })
  const idleSub = makeAgent({ id: 'sub-idle', role: 'sub', parent: 'bot-1', name: 'Idle Reviewer', status: 'idle' })
  const workingSub = makeAgent({ id: 'sub-work', role: 'sub', parent: 'bot-1', name: 'Web UI', status: 'working' })
  const watcherSub = makeAgent({ id: 'sub-watch', role: 'sub', parent: 'sub-work', name: 'Build Watcher', status: 'idle' })
  const unrelated = makeAgent({ id: 'other-bot', role: 'bot', name: 'Other Bot', status: 'working' })

  const servers: ClientDevServer[] = [
    { port: 3000, url: 'http://localhost:3000', address: '127.0.0.1:3000', pid: 101, name: 'vite', command: 'bun run dev', session: 'sub-work', device: 'pc-1' },
    { port: 4000, url: 'http://localhost:4000', address: '127.0.0.1:4000', pid: 102, name: 'other', command: 'bun run dev', session: 'other-bot', device: 'pc-1' },
  ]
  const jobs: WireJob[] = [
    { id: 'job-1', label: 'bun run test:watch', command: 'bun run test:watch', cwd: '/repo', parent: 'sub-watch', status: 'running', started: 1000 },
    { id: 'job-2', label: 'finished build', command: 'bun run build', cwd: '/repo', parent: 'sub-work', status: 'done', started: 500, ended: 900 },
    { id: 'job-3', label: 'unrelated job', command: 'sleep 10', cwd: '/repo', parent: 'other-bot', status: 'running', started: 1000 },
  ]

  const snapshot = collectActivity({
    rootId: 'bot-1',
    agents: [root, idleSub, workingSub, watcherSub, unrelated],
    servers,
    jobs,
  })

  expect(snapshot.summary).toBe('2 agents · 1 server · 1 job')
  expect(snapshot.servers).toHaveLength(1)
  expect(snapshot.servers[0]?.ownerName).toBe('Web UI')
  expect(snapshot.servers[0]?.detail).toBe('localhost:3000')
  expect(snapshot.jobs).toHaveLength(1)
  expect(snapshot.jobs[0]?.ownerName).toBe('Build Watcher')

  expect(snapshot.activeAgents.map(agent => agent.id)).toEqual(['sub-work', 'sub-watch'])
  expect(snapshot.activeAgents.find(agent => agent.id === 'sub-idle')).toBeUndefined()
  expect(snapshot.activeAgents[0]?.statusText).toBe('Working · 1 server')
  expect(snapshot.activeAgents[1]?.statusText).toBe('1 job')
})

test('active agents expand, stop independently of navigation and collapse back to the first five', async () => {
  const { activeAgentsView } = await import('../src/web/profile/activity')
  const agents = sig(Array.from({ length: 12 }, (_, index) => makeAgent({
    id: String(index), name: `Worker ${index}`, role: 'sub', parent: 'root', status: 'working', busySince: Date.now() - 120_000,
  })))
  const read = () => collectActivity({ rootId: 'root', agents: agents.get(), jobs: [], servers: [] })
  const opened: Route[] = []
  const parts = {
    ctx: { kit, shell: { open: (route: Route) => opened.push(route) } },
    store: { stop: async (id: string) => agents.update(all => all.filter(agent => agent.id !== id)) },
    toasts: { attempt: async (_label: string, fn: () => Promise<unknown>) => fn() },
  } as unknown as Parts
  const view = activeAgentsView({ parts, read, servers: () => undefined, jobs: () => undefined }, () => ({ session: 'root', device: 'pc' }))
  let bubbled = 0
  const host = mount(<div onClick={() => bubbled++}>{view}</div>)
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-label^="Open "]')]
  const toggle = () => flushSync(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click())
  expect(read().summary).toBe('12 agents')
  expect(rows()).toHaveLength(5)
  expect(rows()[0]?.textContent).toContain('Working · 2m')
  toggle()
  expect(rows()).toHaveLength(12)
  bubbled = 0
  flushSync(() => host.querySelector<HTMLButtonElement>('button[aria-label="Stop Worker 7"]')!.click())
  expect(bubbled).toBe(0)
  expect(opened).toEqual([])
  expect(rows()).toHaveLength(11)
  rows()[7]!.click()
  expect(opened).toEqual([{ kind: 'thread', id: '8' }])
  toggle()
  expect(rows()).toHaveLength(5)
  flushSync(() => agents.set([]))
  expect(read().summary).toBe('')
  expect(rows()).toHaveLength(0)
})

test('runningActivityView Stop and Open buttons trigger server and job actions', () => {
  const opened: DevServerTarget[] = []
  const stoppedServers: DevServerTarget[] = []
  const cancelledJobs: string[] = []

  const server: ClientDevServer = {
    port: 5173,
    url: 'http://localhost:5173',
    address: '127.0.0.1:5173',
    pid: 202,
    name: 'dev-app',
    command: 'bun run dev',
    session: 'sub-work',
    device: 'pc-1',
  }
  const job: WireJob = {
    id: 'job-99',
    label: 'typecheck watch',
    command: 'bunx tsrs --watch',
    cwd: '/repo',
    parent: 'sub-watch',
    status: 'running',
    started: Date.now() - 5_000,
  }

  const devServers: DevServers = {
    list: () => [server],
    open: target => opened.push(target),
    stop: target => stoppedServers.push(target),
  }
  const jobsService: Jobs = {
    detail: job => <pre>{job.command}</pre>,
    list: () => [job],
    cancel: async id => {
      cancelledJobs.push(id)
    },
  }
  const parts = {
    ctx: { kit },
    toasts: { attempt: async (_label: string, fn: () => Promise<unknown>) => fn() },
  } as unknown as Parts

  const subject: Subject = { session: 'bot-1', device: 'pc-1' }
  const host = mount(
    runningActivityView(
      {
        parts,
        servers: () => devServers,
        jobs: () => jobsService,
        read: () => ({
          servers: [{ server, title: 'dev-app', ownerName: 'Web UI', detail: 'localhost:5173' }],
          jobs: [{ job, title: 'typecheck watch', ownerName: 'Build Watcher' }],
          activeAgents: [],
          summary: '1 server · 1 job',
        }),
      },
      () => subject,
    ),
  )

  expect(host.textContent).toContain('Owner: Web UI')
  expect(host.textContent).toContain('Owner: Build Watcher')
  const command = host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!
  expect(host.textContent).not.toContain(job.command)
  flushSync(() => command.click())
  expect(host.textContent).toContain(job.command)
  flushSync(() => command.click())
  expect(host.textContent).not.toContain(job.command)

  const openButton = host.querySelector('button[aria-label="Open dev-app"]') as HTMLButtonElement | null
  const stopServerButton = host.querySelector('button[aria-label="Stop dev-app"]') as HTMLButtonElement | null
  const stopJobButton = host.querySelector('button[aria-label="Stop typecheck watch"]') as HTMLButtonElement | null

  expect(openButton).not.toBeNull()
  expect(stopServerButton).not.toBeNull()
  expect(stopJobButton).not.toBeNull()

  openButton?.click()
  stopServerButton?.click()
  flushSync(() => stopJobButton?.click())
  expect(host.textContent).not.toContain(job.command)

  expect(opened).toEqual([server])
  expect(stoppedServers).toEqual([server])
  expect(cancelledJobs).toEqual(['job-99'])
})

function enter(input: HTMLInputElement, value: string) {
  input.type = 'text'
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  flushSync(() => input.dispatchEvent(new window.Event('input', { bubbles: true })))
}

test('a thread link resolves a historical subagent once and opens its agent screen', async () => {
  const { botStore } = await import('../src/web/store')
  const agent = makeAgent({ id: 'review', name: 'Reviewer', role: 'sub', parent: 'studio' })
  const summaries = new Map<string, AgentSummary>()
  const route = { kind: 'thread', id: agent.id }
  const calls: unknown[] = []
  const ctx = {
    on: () => {},
    effect: () => {},
    savedFolders: { device: () => [] },
    agents: {
      get: (id: string) => summaries.get(id),
      keep(found: AgentSummary) {
        summaries.set(found.id, found)
        return found
      },
    },
    shell: { current: () => route, open: (next: Route) => Object.assign(route, next) },
    wire: {
      ready: () => true,
      async call(request: unknown, input: unknown) {
        calls.push([request, input])
        return agent
      },
    },
  } as unknown as BotsContext
  const store = botStore(ctx)
  await Promise.all([store.selected.resolve(), store.selected.resolve()])
  expect(store.find(agent.id)).toEqual(agent)
  expect(route).toEqual({ kind: 'bot', id: agent.id })
  expect(calls).toEqual([[agentGet, { agentId: agent.id }]])
})

test('Details keeps edits through activity and immediately saves the current bot only', async () => {
  const { InspectorBody } = await import('../../../inspector/inspector/src/web/inspector-view')
  const { botStore } = await import('../src/web/store')
  const agents = sig([makeAgent({ id: 'first', role: 'bot', name: 'Orchard' }), makeAgent({ id: 'second', role: 'bot', name: 'Harbor' })])
  const calls: unknown[] = []
  const ctx = {
    kit,
    get: () => undefined,
    on: () => {},
    effect: () => {},
    agents: { get: (id: string) => agents.get().find(agent => agent.id === id), keep: (agent: AgentSummary) => agent },
    savedFolders: { device: () => [] },
    wire: {
      call: async (request: unknown, input: { agentId: string; patch: object }) => {
        calls.push([request, input])
        return { ...agents.get().find(agent => agent.id === input.agentId), ...input.patch }
      },
    },
  } as unknown as BotsContext
  const parts = {
    ctx,
    store: botStore(ctx),
    advanced: sig(true),
    toasts: { attempt: async (_label: string, fn: () => Promise<unknown>) => fn() },
  } as unknown as Parts
  const session = sig('first')
  const editing = sig(true)
  const saved = Promise.withResolvers<void>()
  const disposed: string[] = []
  const editor = {
    id: 'details',
    shows: () => true,
    render(subject: () => Subject, done: () => void) {
      const id = subject().session
      registerInScope(() => disposed.push(id))
      return agentEditor(parts, subject, done)
    },
  }
  const shell = { subjectOf: () => ({ session: parts.store.find(session.get())!.id, device: 'pc' }) } as unknown as Shell
  const inspector = {
    shell,
    editorFor: () => editor,
    isEditing: () => editing.get(),
    startEdit: () => editing.set(true),
    stopEdit: () => {
      flushSync(() => editing.set(false))
      saved.resolve()
    },
    usageWatcher: () => undefined,
    shownRows: () => [],
    activitySummary: () => '',
  }
  const host = mount(<InspectorBody route={() => ({ kind: 'bot', id: session.get() })} parts={inspector} />)
  const field = (label: string) => host.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!
  function rename(name: string) {
    enter(field('Name'), name)
    for (let update = 0; update < 3; update++) {
      flushSync(() => agents.update(list => list.map(agent => ({ ...agent, spent: agent.spent + 1 }))))
      expect(field('Name').value).toBe(name)
    }
  }

  expect(field('Name').value).toBe('Orchard')
  rename('Meadow')
  flushSync(() => session.set('second'))
  expect(field('Name').value).toBe('Harbor')
  expect(disposed).toEqual(['first'])
  rename('Station')
  enter(field('Monthly limit in dollars'), '42.5')
  const save = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Save')!
  save.click()
  await saved.promise
  expect(calls).toEqual([[agentUpdate, { agentId: 'second', patch: { name: 'Station', budget: 42.5 } }]])
  expect(disposed).toEqual(['first', 'second'])
})

test('Tasks keeps new routines and custom tab fields across updates and releases inactive slots', async () => {
  const { PanelBody, PanelHead } = await import('../../../panel/panel/src/panel-view')
  const { PlanTabView } = await import('../../../panel/panel/src/plan/plan-tab')
  const { schedulesBlock } = await import('../src/web/schedules')
  const subject = sig<Subject>({ session: 'first', device: 'pc' })
  const shell = { subjectOf: () => subject.get(), state: () => 'desktop' } as unknown as Shell
  const parts = { ctx: { kit }, store: { schedules: { list: () => [] } } } as unknown as Parts
  const disposed: string[] = []
  const schedules: TasksSection = {
    id: 'schedules',
    order: 1,
    shows: () => true,
    render: read => {
      registerInScope(() => disposed.push('schedules'))
      return schedulesBlock(parts, read().session)
    },
  }
  const deps = { kit, plans: () => undefined, commands: { runningIn: () => [] }, sections: sig([schedules]) } as unknown as PlanTabDeps
  const field = (label: string) => {
    registerInScope(() => disposed.push(label))
    return kit.textInput({ bindValue: sig(''), placeholder: label })
  }
  const tab: PanelTab = {
    id: 'tasks',
    label: 'Tasks',
    icon: 'book',
    order: 1,
    shows: () => true,
    head: () => field('Header'),
    render: read => (
      <>
        {field('Body')}
        <PlanTabView deps={deps} subject={read} />
      </>
    ),
  }
  const active = sig<PanelTab | undefined>(tab)
  const panel = { kit, shell, shownTabs: () => [tab], activeOf: () => active.get(), pick: () => {} }
  const route = () => ({ kind: 'bot', id: 'first' })
  const host = mount(
    <>
      <PanelHead parts={panel} route={route} />
      <PanelBody parts={panel} route={route} />
    </>,
  )
  flushSync(() => [...host.querySelectorAll('button')].find(button => button.textContent === 'Add routine')!.click())
  const input = (placeholder: string) => host.querySelector<HTMLInputElement>('input[placeholder="' + placeholder + '"]')!
  const labels = ['Morning check-in', 'Header', 'Body']
  for (const label of labels) enter(input(label), 'Draft ' + label)
  for (let update = 0; update < 3; update++) {
    flushSync(() => subject.update(current => ({ ...current })))
    for (const label of labels) expect(input(label).value).toBe('Draft ' + label)
  }
  flushSync(() => active.set(undefined))
  expect(disposed.sort()).toEqual(['Body', 'Header', 'schedules'])
})

test('inspector toggles between default Details view and Edit view with live running count', async () => {
  const { inspector } = await import('@sand/inspector/contract')
  const { kit: kitService } = await import('@sand/ui-kit/contract')
  const { shell } = await import('@sand/ui-shell/contract')
  const app = createApp()
  let registeredAside: Aside | undefined
  const subject: Subject = { session: 'bot-1', device: 'pc-1' }
  const route: Route = { kind: 'bot', id: 'bot-1' }

  app.provide(kitService, kit)
  app.provide(shell, {
    aside(spec: Aside) {
      registeredAside = spec
      return () => {}
    },
    subjectOf: () => subject,
  } as unknown as Shell)

  app.plugin(inspectorPlugin)
  await app.settled()
  const api = app.get(inspector) as Inspector
  expect(registeredAside).toBeDefined()

  const running = sig('12 agents · 1 job')
  api.activitySummary(() => running.get())
  api.row({
    id: 'session-row',
    group: 'place',
    order: 10,
    shows: () => true,
    render: () => 'Session info row',
  })
  api.editor({
    id: 'agent-edit',
    shows: () => true,
    render: (_subject, done) => <>Edit form fields{kit.primaryAction({ onClick: done }, 'Done Editing')}</>,
  })

  const host = mount(
    <>
      {registeredAside!.head!(() => route)}
      {registeredAside!.render(() => route)}
    </>,
  )

  expect(host.textContent).toContain('Details')
  expect(host.textContent).toContain('12 agents · 1 job')
  flushSync(() => running.set(''))
  expect(host.textContent).not.toContain('12 agents · 1 job')
  flushSync(() => running.set('1 job'))
  expect(host.textContent).toContain('1 job')
  expect(host.textContent).toContain('Session info row')
  expect(host.textContent).not.toContain('Edit form fields')

  const editButton = host.querySelector('button[aria-label="Edit"]') as HTMLButtonElement | null
  expect(editButton).not.toBeNull()
  flushSync(() => editButton?.click())

  expect(host.textContent).toContain('Edit form fields')
  expect(host.textContent).not.toContain('Session info row')
  expect(host.textContent).not.toContain('1 job')

  const backButton = host.querySelector('button[title="Back to Details"]') as HTMLButtonElement | null
  expect(backButton).not.toBeNull()
  flushSync(() => backButton?.click())

  expect(host.textContent).toContain('Session info row')
  expect(host.textContent).not.toContain('Edit form fields')

  const editButtonAgain = host.querySelector('button[aria-label="Edit"]') as HTMLButtonElement | null
  flushSync(() => editButtonAgain?.click())
  const doneButton = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Done Editing')
  flushSync(() => doneButton?.click())

  expect(host.textContent).toContain('Session info row')
  expect(host.textContent).not.toContain('Edit form fields')
  await app.dispose()
})
