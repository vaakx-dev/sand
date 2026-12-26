import type { Message } from '@sand/chats/contract'
import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { createBridge } from '../src/apps/bridge'
import type { AppPlan, LLMEvent, LLMRequest, ThreadRef } from '../src/contract'

const asked = (text: string): Message => ({ role: 'user', content: [{ type: 'text', text }] })

const drain = async (events: AsyncIterable<LLMEvent>) => {
  let native: ThreadRef['native']
  for await (const event of events) if (event.type === 'done') native = event.native
  return native
}

const fakePlan = (idleForMs?: number) => {
  const opened: Array<string | undefined> = []
  let closed = 0
  const plan: AppPlan = {
    id: 'fake-app',
    label: 'Fake',
    name: 'Fake',
    detail: '',
    logo: '',
    app: 'Fake',
    install: '',
    caps: { native: true, resume: true, inject: false, reconfigure: [], processScope: 'thread', cacheTtlMs: 300_000 },
    toolLoading: 'search',
    ...(idleForMs !== undefined && { idleForMs }),
    status: async () => ({ installed: true, signedIn: true }),
    signIn: () => Promise.reject(new Error('no sign-in')),
    signOut: async () => {},
    models: async () => [],
    async open(_setup, output, resume) {
      opened.push(resume)
      return {
        id: resume ?? 'session-1',
        send() {
          output.text('ok')
          output.finish('end_turn')
        },
        answer() {},
        interrupt: async () => {},
        close: async () => {
          closed += 1
        },
      }
    },
  }
  return { plan, opened, closed: () => closed }
}

test('an app plan evicts idle sessions after its configured idleForMs and resumes on the next turn', async () => {
  const short = fakePlan(30)
  const long = fakePlan(500)
  const shortBridge = createBridge(short.plan, tmpdir(), () => undefined)
  const longBridge = createBridge(long.plan, tmpdir(), () => undefined)
  const thread: ThreadRef = { id: 't1', generation: 1, fresh: true, seenHead: null, cwd: tmpdir() }
  const first: LLMRequest & { model: string } = { model: 'm', system: '', messages: [asked('hi')], delta: [asked('hi')], tools: [], thread }

  const native = await drain(shortBridge.stream(first))
  await drain(longBridge.stream(first))

  await Bun.sleep(80)
  expect(short.closed()).toBe(1)
  expect(long.closed()).toBe(0)

  const second: LLMRequest & { model: string } = {
    model: 'm',
    system: '',
    messages: [asked('hi'), asked('again')],
    delta: [asked('again')],
    tools: [],
    thread: { ...thread, fresh: false, seenHead: 'h1', native },
  }
  await drain(shortBridge.stream(second))
  expect(short.opened).toEqual([undefined, 'session-1'])

  shortBridge.close()
  longBridge.close()
})

test('plan.aside runs even when the live session entry was evicted', async () => {
  const { plan } = fakePlan(20)
  const seen: string[] = []
  plan.aside = async (_setup, ask) => {
    seen.push(ask.question)
    return { text: 'Run the tests', usage: { input: 10, output: 3 } }
  }
  const bridge = createBridge(plan, tmpdir(), () => undefined)
  const thread: ThreadRef = { id: 't-evict', generation: 1, fresh: true, seenHead: null, cwd: tmpdir() }
  const first: LLMRequest & { model: string } = { model: 'm', system: '', messages: [asked('hi')], delta: [asked('hi')], tools: [], thread }

  await drain(bridge.stream(first))
  await Bun.sleep(60)

  let reply = ''
  for await (const event of bridge.stream({ ...first, messages: [asked('hi'), asked('What next?')], aside: true })) {
    if (event.type === 'done') reply = event.message.content[0]?.type === 'text' ? event.message.content[0].text : ''
  }

  expect(seen).toEqual(['What next?'])
  expect(reply).toBe('Run the tests')
  bridge.close()
})

test('a live idle session releases the completed step delta', async () => {
  const app = fakePlan()
  const bridge = createBridge(app.plan, tmpdir(), () => undefined)
  async function send() {
    const delta = [asked('x'.repeat(500_000))]
    const ref = new WeakRef(delta)
    const thread = { id: 'idle', generation: 1, fresh: true, seenHead: null, cwd: tmpdir() }
    await drain(bridge.stream({ model: 'm', system: '', messages: [], delta, tools: [], thread }))
    return ref
  }
  try {
    const sent = await send()
    await new Promise<void>(resolve => setImmediate(resolve))
    Bun.gc(true)
    expect(sent.deref() === undefined).toBe(true)
    expect(app.closed()).toBe(0)
  } finally {
    bridge.close()
  }
})
