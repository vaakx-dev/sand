import type { Message } from '@sand/chats/contract'
import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { createBridge } from '../src/apps/bridge'
import { type AppPlan, type LLMEvent, type LLMRequest, ThreadLost, type ThreadRef } from '../src/contract'

const asked = (text: string): Message => ({ role: 'user', content: [{ type: 'text', text }] })

const drain = async (events: AsyncIterable<LLMEvent>) => {
  let reply = ''
  let native: ThreadRef['native']
  for await (const event of events) {
    if (event.type === 'done') {
      reply = event.message.content[0]?.type === 'text' ? event.message.content[0].text : ''
      native = event.native
    }
  }
  return { reply, native }
}

const makePlan = (behavior: (attempt: number, resume: string | undefined) => 'ok' | 'resumable-exit' | 'open-fail') => {
  const opened: Array<string | undefined> = []
  let attempts = 0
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
    status: async () => ({ installed: true, signedIn: true }),
    signIn: () => Promise.reject(new Error('no sign-in')),
    signOut: async () => {},
    models: async () => [],
    async open(_setup, output, resume) {
      opened.push(resume)
      const mode = behavior(attempts++, resume)
      if (mode === 'open-fail') throw new Error('native session missing on disk')
      return {
        id: resume ?? 'session-1',
        send() {
          if (mode === 'resumable-exit') {
            queueMicrotask(() => output.exit(new Error('tools lost'), { resumable: true }))
            return
          }
          output.text('recovered')
          output.finish('end_turn')
        },
        answer() {},
        interrupt: async () => {},
        close: async () => {},
      }
    },
  }
  return { plan, opened }
}

const requestFor = (): LLMRequest & { model: string } => {
  const thread: ThreadRef = { id: 't1', generation: 1, fresh: true, seenHead: null, cwd: tmpdir() }
  return { model: 'm', system: '', messages: [asked('hi')], delta: [asked('hi')], tools: [], thread }
}

test('a resumable exit mid-step reopens the existing native session id instead of retiring the thread', async () => {
  const { plan, opened } = makePlan(attempt => (attempt === 0 ? 'resumable-exit' : 'ok'))
  const bridge = createBridge(plan, tmpdir(), () => undefined)
  try {
    const result = await drain(bridge.stream(requestFor()))
    expect(result).toEqual({ reply: 'recovered', native: { id: 'session-1', cwd: tmpdir() } })
    expect(opened).toEqual([undefined, 'session-1'])
  } finally {
    bridge.close()
  }
})

test('a resumable exit falls back to ThreadLost when reopening the native session fails', async () => {
  const { plan, opened } = makePlan(attempt => (attempt === 0 ? 'resumable-exit' : 'open-fail'))
  const bridge = createBridge(plan, tmpdir(), () => undefined)
  try {
    await expect(drain(bridge.stream(requestFor()))).rejects.toBeInstanceOf(ThreadLost)
    expect(opened).toEqual([undefined, 'session-1'])
  } finally {
    bridge.close()
  }
})

test('a resumable exit retries at most once per step so repeated losses cannot loop infinitely', async () => {
  const { plan, opened } = makePlan(() => 'resumable-exit')
  const bridge = createBridge(plan, tmpdir(), () => undefined)
  try {
    await expect(drain(bridge.stream(requestFor()))).rejects.toBeInstanceOf(ThreadLost)
    expect(opened).toEqual([undefined, 'session-1'])
  } finally {
    bridge.close()
  }
})
