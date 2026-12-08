import type { AgentSummary } from '@sand/agents/contract'
import type { ClientDevServer, DevServerTarget, DevServers } from '@sand/dev-servers/contract'
import { inspector, type Inspector } from '@sand/inspector/contract'
import type { Jobs, WireJob } from '@sand/jobs/contract'
import { kit as kitService } from '@sand/ui-kit/contract'
import { shell, type Aside, type Route, type Shell, type Subject } from '@sand/ui-shell/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { parseHTML } from 'linkedom'
import type { Parts } from '../src/web/parts'

const { document, window } = parseHTML('<html><body></body></html>')

let collectActivity: typeof import('../src/web/profile/activity').collectActivity
let runningActivityView: typeof import('../src/web/profile/activity').runningActivityView
let agentEditor: typeof import('../src/web/profile/details').agentEditor
let mount: typeof import('@vaakx-dev/vrui').mount
let sig: typeof import('@vaakx-dev/vrui').sig
let div: typeof import('@vaakx-dev/vrui').div
let kit: typeof import('../../../look/kit/src/kit').kit
let inspectorPlugin: typeof import('../../../inspector/inspector/src/index').default

beforeAll(async () => {
  Object.assign(globalThis, {
    document,
    window,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLSelectElement: window.HTMLSelectElement,
    SVGElement: window.SVGElement,
    DocumentFragment: window.DocumentFragment,
    Comment: window.Comment,
    Text: window.Text,
  })
  const vrui = await import('@vaakx-dev/vrui')
  mount = vrui.mount
  sig = vrui.sig
  div = vrui.div
  kit = (await import('../../../look/kit/src/kit')).kit
  inspectorPlugin = (await import('../../../inspector/inspector/src/index')).default
  const activity = await import('../src/web/profile/activity')
  collectActivity = activity.collectActivity
  runningActivityView = activity.runningActivityView
  agentEditor = (await import('../src/web/profile/details')).agentEditor
})

afterAll(() => {
  for (const name of [
    'document',
    'window',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'SVGElement',
    'DocumentFragment',
    'Comment',
    'Text',
  ]) {
    Reflect.deleteProperty(globalThis, name)
  }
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

test('collectActivity rolls up descendant servers and jobs and filters out idle internal bots', () => {
  const root = makeAgent({ id: 'proj-1', role: 'project', name: 'Acme App', status: 'idle' })
  const idleInternal = makeAgent({ id: 'int-idle', role: 'internal', parent: 'proj-1', name: 'Idle Reviewer', status: 'idle' })
  const workingInternal = makeAgent({ id: 'int-work', role: 'internal', parent: 'proj-1', name: 'Web UI', status: 'working' })
  const watcherSub = makeAgent({ id: 'sub-watch', role: 'sub', parent: 'int-work', name: 'Build Watcher', status: 'idle' })
  const unrelated = makeAgent({ id: 'other-bot', role: 'bot', name: 'Other Bot', status: 'working' })

  const servers: ClientDevServer[] = [
    { port: 3000, url: 'http://localhost:3000', address: '127.0.0.1:3000', pid: 101, name: 'vite', command: 'bun run dev', session: 'int-work', device: 'pc-1' },
    { port: 4000, url: 'http://localhost:4000', address: '127.0.0.1:4000', pid: 102, name: 'other', command: 'bun run dev', session: 'other-bot', device: 'pc-1' },
  ]
  const jobs: WireJob[] = [
    { id: 'job-1', label: 'bun run test:watch', command: 'bun run test:watch', cwd: '/repo', parent: 'sub-watch', status: 'running', started: 1000 },
    { id: 'job-2', label: 'finished build', command: 'bun run build', cwd: '/repo', parent: 'int-work', status: 'done', started: 500, ended: 900 },
    { id: 'job-3', label: 'unrelated job', command: 'sleep 10', cwd: '/repo', parent: 'other-bot', status: 'running', started: 1000 },
  ]

  const snapshot = collectActivity({
    rootId: 'proj-1',
    agents: [root, idleInternal, workingInternal, watcherSub, unrelated],
    servers,
    jobs,
  })

  expect(snapshot.runningCount).toBe(2)
  expect(snapshot.servers).toHaveLength(1)
  expect(snapshot.servers[0]?.ownerName).toBe('Web UI')
  expect(snapshot.servers[0]?.detail).toBe('localhost:3000')
  expect(snapshot.jobs).toHaveLength(1)
  expect(snapshot.jobs[0]?.ownerName).toBe('Build Watcher')

  expect(snapshot.activeAgents.map(agent => agent.id)).toEqual(['int-work', 'sub-watch'])
  expect(snapshot.activeAgents.find(agent => agent.id === 'int-idle')).toBeUndefined()
  expect(snapshot.activeAgents[0]?.statusText).toBe('Working · 1 server')
  expect(snapshot.activeAgents[1]?.statusText).toBe('1 job')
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
    session: 'int-work',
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
    list: () => [job],
    cancel: async id => {
      cancelledJobs.push(id)
    },
  }
  const parts = {
    ctx: { kit },
    toasts: { attempt: async (_label: string, fn: () => Promise<unknown>) => fn() },
  } as unknown as Parts

  const subject: Subject = { session: 'proj-1', device: 'pc-1' }
  const host = document.createElement('div')
  mount(
    host,
    {},
    runningActivityView(
      {
        parts,
        servers: () => devServers,
        jobs: () => jobsService,
        read: () => ({
          servers: [{ server, title: 'dev-app', ownerName: 'Web UI', detail: 'localhost:5173' }],
          jobs: [{ job, title: 'typecheck watch', ownerName: 'Build Watcher' }],
          activeAgents: [],
          runningCount: 2,
        }),
      },
      () => subject,
    ),
  )

  expect(host.textContent).toContain('Owner: Web UI')
  expect(host.textContent).toContain('Owner: Build Watcher')

  const openButton = host.querySelector('button[aria-label="Open dev-app"]') as HTMLButtonElement | null
  const stopServerButton = host.querySelector('button[aria-label="Stop dev-app"]') as HTMLButtonElement | null
  const stopJobButton = host.querySelector('button[aria-label="Stop typecheck watch"]') as HTMLButtonElement | null

  expect(openButton).not.toBeNull()
  expect(stopServerButton).not.toBeNull()
  expect(stopJobButton).not.toBeNull()

  openButton?.click()
  stopServerButton?.click()
  stopJobButton?.click()

  expect(opened).toEqual([server])
  expect(stoppedServers).toEqual([server])
  expect(cancelledJobs).toEqual(['job-99'])
})

test('agentEditor saves edited fields and invokes done callback', async () => {
  const agent = makeAgent({ id: 'proj-1', role: 'project', name: 'Acme App', group: 'Work' })
  const patches: unknown[] = []
  let doneCalled = 0

  const parts = {
    ctx: {
      kit,
      get: () => undefined,
    },
    store: {
      find: (id: string) => (id === 'proj-1' ? agent : undefined),
      savedFolders: { list: sig(undefined), add: async () => undefined },
      update: async (_id: string, patch: unknown) => {
        patches.push(patch)
        return { ...agent, ...(patch as Record<string, unknown>) }
      },
    },
    advanced: sig(false),
    toasts: { attempt: async (_label: string, fn: () => Promise<unknown>) => fn() },
  } as unknown as Parts

  const subject: Subject = { session: 'proj-1', device: 'pc-1' }
  const host = document.createElement('div')
  mount(host, {}, agentEditor(parts, () => subject, () => {
    doneCalled += 1
  }))

  const nameInput = host.querySelector('input[aria-label="Name"]') as HTMLInputElement | null
  expect(nameInput?.value).toBe('Acme App')
  if (nameInput) {
    nameInput.value = 'Acme Platform'
    nameInput.dispatchEvent(new window.Event('input', { bubbles: true }))
  }

  const saveButton = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Save')
  expect(saveButton).toBeDefined()
  saveButton?.click()
  await Bun.sleep(0)

  expect(patches).toEqual([{ name: 'Acme Platform' }])
  expect(doneCalled).toBe(1)
})

test('inspector toggles between default Details view and Edit view with live running count', async () => {
  const app = createApp()
  let registeredAside: Aside | undefined
  const subject: Subject = { session: 'proj-1', device: 'pc-1' }
  const route: Route = { kind: 'bot', id: 'proj-1' }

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

  const running = sig(2)
  api.runningCount(() => running.get())
  api.row({
    id: 'session-row',
    group: 'place',
    order: 10,
    shows: () => true,
    render: () => div({}, 'Session info row'),
  })
  api.editor({
    id: 'agent-edit',
    shows: () => true,
    render: (_subject, done) =>
      div(
        {},
        div({}, 'Edit form fields'),
        kit.primaryAction({ onClick: done }, 'Done Editing'),
      ),
  })

  const host = document.createElement('div')
  mount(
    host,
    {},
    div(
      {},
      registeredAside!.head!(() => route),
      registeredAside!.render(() => route),
    ),
  )

  expect(host.textContent).toContain('Details')
  expect(host.textContent).toContain('2 running')
  expect(host.textContent).toContain('Session info row')
  expect(host.textContent).not.toContain('Edit form fields')

  const editButton = host.querySelector('button[aria-label="Edit"]') as HTMLButtonElement | null
  expect(editButton).not.toBeNull()
  editButton?.click()

  expect(host.textContent).toContain('Edit form fields')
  expect(host.textContent).not.toContain('Session info row')
  expect(host.textContent).not.toContain('2 running')

  const backButton = host.querySelector('button[title="Back to Details"]') as HTMLButtonElement | null
  expect(backButton).not.toBeNull()
  backButton?.click()

  expect(host.textContent).toContain('Session info row')
  expect(host.textContent).not.toContain('Edit form fields')

  const editButtonAgain = host.querySelector('button[aria-label="Edit"]') as HTMLButtonElement | null
  editButtonAgain?.click()
  const doneButton = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Done Editing')
  doneButton?.click()

  expect(host.textContent).toContain('Session info row')
  expect(host.textContent).not.toContain('Edit form fields')
  await app.dispose()
})
