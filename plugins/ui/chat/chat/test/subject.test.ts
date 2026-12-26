import { shell, type Shell, type SubjectSource } from '@sand/ui-shell/contract'
import { threadRouteKind, type Threads } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { inject } from '../src/context'
import { draftRoute } from '../src/contract'
import chat from '../src/index'

test('chat chrome shares a subject until its place or draft changes', async () => {
  const app = createApp()
  const thread = { id: 'one', device: 'pc', info: { cwd: '/alpha', title: 'One' } }
  const sources: SubjectSource[] = []
  const register = () => () => {}
  app.provide(shell, {
    route: register, mount: register,
    subject(source: SubjectSource) {
      sources.push(source)
      return () => {}
    },
  } as unknown as Shell)
  app.provide(inject.threads, { get: () => thread, drafting: () => ({ ...thread, cwd: thread.info.cwd }) } as unknown as Threads)
  for (const token of [inject.kit, inject.turns, inject.projects, inject.shownChats, inject.transcriptParts]) app.provide<unknown>(token, {})
  app.plugin(chat)
  await app.settled()
  try {
    const subject = (kind = threadRouteKind) => sources.map(read => read({ kind, id: thread.id })).find(Boolean)
    const first = subject()
    expect(first).toEqual({ session: 'one', device: 'pc', cwd: '/alpha' })
    thread.info.title = 'Renamed'
    expect(subject()).toBe(first)
    thread.info.cwd = '/beta'
    expect(subject()?.cwd).toBe('/beta')
    thread.device = 'remote'
    expect(subject()?.device).toBe('remote')
    const draft = subject(draftRoute)
    expect(draft?.draft).toBe(true)
    expect(subject(draftRoute)).toBe(draft)
  } finally {
    await app.dispose()
  }
})
