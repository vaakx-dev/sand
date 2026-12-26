import { type Entry, type Message, type Session, sessionEntry } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { summaryIndex } from '../src/summaries'

let sand: Sand
let chat: Session

beforeEach(async () => {
  sand = await startSand([])
  chat = sand.sessions.thread(sand.home)
})

afterEach(() => sand.stop())

test('a cold context reads only the selected suffix and extends it across appends', () => {
  const { db } = sand.app.get(ledger)!
  const data = JSON.stringify({ role: 'user', content: [{ type: 'text', text: 'x'.repeat(1800) }] })
  db.run(
    `with recursive rows(n) as (values(1) union all select n + 1 from rows where n < 5000)
     insert into entries(id, session, parent, at, type, data)
     select 'old-' || n, ?, case when n > 1 then 'old-' || (n - 1) end, n, 'message', ? from rows`,
    [chat.id, data],
  )
  chat.checkout('old-5000')
  const reset = chat.append('compaction', { summary: 'Earlier work', keep: null })
  const seen = chat.append('message', { role: 'assistant', content: [] })
  const prompt = chat.append('message', { role: 'user', content: [] })
  const types = ['fresh-context', 'compaction']
  const tail = chat.pathSince('old-1', types)
  expect(tail).toEqual([reset, seen, prompt])
  const reply = chat.append('message', { role: 'assistant', content: [] })
  const delta = chat.pathSince(seen.id, types)
  expect(delta).toEqual([seen, prompt, reply])
  expect(delta[0]).toBe(tail[1])
  expect(tail).toHaveLength(3)
  const full = chat.path()
  expect(full).toHaveLength(5004)
  expect(full.slice(5000)).toEqual([...tail, reply])
  chat.checkout(reset.id)
  const branch = chat.append('note', 'different branch')
  expect(chat.pathSince(reply.id, types)).toEqual([reset, branch])
  expect(chat.pathSince('missing', types)).toEqual([reset, branch])
  const fresh = chat.append('fresh-context', {})
  expect(chat.pathSince(reset.id, types)).toEqual([fresh])
  chat.checkout('old-2')
  expect(chat.pathSince(reply.id, types).map(entry => entry.id)).toEqual(['old-1', 'old-2'])
})

test('a synchronous chat list and a yielding warm-up each read the complete summary index', async () => {
  const { db } = sand.app.get(ledger)!
  db.run(`with recursive rows(n) as (values(1) union all select n + 1 from rows where n < 1200)
    insert into chats (id, created, cwd, kind) select 'chat-' || n, n, '.', 'thread' from rows`)
  const index = summaryIndex(db)
  const warming = index.warm()
  const during = index.list().map(chat => chat.id)
  await warming
  expect(during).toHaveLength(1201)
  expect(index.list().map(chat => chat.id)).toEqual(during)
})

test('entry observers can acquire a second write lock and never see rolled back appends', () => {
  const { db, tx } = sand.app.get(ledger)!
  const observer = new Database(db.filename)
  const seen: unknown[] = []
  sand.app.on(sessionEntry, (_, entry) => {
    observer.transaction(() => seen.push(entry.data)).immediate()
  })
  try {
    const fail = () => tx(() => {
      chat.append('note', 'discard')
      throw new Error('rollback')
    })
    tx(() => {
      chat.append('note', 'first')
      expect(fail).toThrow('rollback')
      chat.append('note', 'second')
      expect(seen).toEqual([])
    })
    expect(fail).toThrow('rollback')
    expect(seen).toEqual(['first', 'second'])
    expect(chat.path().map(entry => entry.data)).toEqual(seen)
  } finally {
    observer.close()
  }
})

test('turn reads skip both unrelated history and abandoned results from the same turn', () => {
  chat.append('note', 'history')
  const prompt = chat.append('note', 'prompt', { turn: 'turn' })
  chat.append('note', 'abandoned', { turn: 'turn' })
  chat.checkout(prompt.id)
  chat.append('note', 'unrelated')
  const result = chat.append('note', 'kept', { turn: 'turn' })
  expect(chat.path('turn', prompt.id)).toEqual([prompt, result])
})

const said = (role: Message['role'], text: string): Message => ({ role, content: [{ type: 'text', text }] })

const ids = (entries: Entry[]) => entries.map(entry => entry.id)

const turn = (n: number) => [
  chat.append('message', said('user', `ask ${n}`)),
  chat.append('message', { role: 'assistant', content: [{ type: 'tool_call', id: `call-${n}`, name: 'read', input: {} }] }),
  chat.append('message', { role: 'user', content: [{ type: 'tool_result', callId: `call-${n}`, content: [{ type: 'text', text: 'file' }] }] }),
  chat.append('message', said('assistant', `answer ${n}`)),
]

test('each append advances sync once and direct inserts still update summaries', () => {
  const { db } = sand.app.get(ledger)!
  sand.sessions.rename(chat.id, 'Transcript')
  const sequence = db.query<{ seq: number }, []>('select max(seq) as seq from changes')
  const start = sequence.get()!.seq
  const before = sand.sessions.synced(null, [])
  const message = chat.append('message', said('user', 'First'), { at: 100 })
  const system = chat.append('system', {}, { at: 300 })
  expect([message.seq, system.seq, sequence.get()!.seq]).toEqual([start + 1, start + 2, start + 2])
  const appended = sand.sessions.synced(before.sync, [])
  expect(appended.sessions).toMatchObject([{ id: chat.id, head: system.id, updated: 100, messages: 1 }])

  db.query("insert into entries (id, session, parent, at, type, data) values ('import', ?, ?, 200, 'message', ?)")
    .run(chat.id, system.id, JSON.stringify(said('assistant', 'Imported')))
  expect(sand.sessions.synced(appended.sync, []).sessions).toMatchObject([{ id: chat.id, head: system.id, updated: 200, messages: 2 }])
  expect(sequence.get()!.seq).toBe(start + 3)
})

test('retained histories share 64 MiB and evict the least recently used chat on overflow', () => {
  const other = sand.sessions.thread(sand.home)
  const { tx } = sand.app.get(ledger)!
  const payload = 'x'.repeat(1024 * 1024 - 2)
  const fill = (session: Session) => {
    session.entries()
    const append = session.prepareAppend('note', payload)
    const first = append()
    for (let i = 1; i < 32; i++) append()
    return first
  }
  const first = tx(() => fill(chat))
  const second = tx(() => fill(other))
  expect(chat.entry(first.id)).toBe(first)
  expect(other.entry(second.id)).toBe(second)
  other.append('note', 'overflow')
  expect(chat.entry(first.id)).not.toBe(first)
  expect(other.entry(second.id)).toBe(second)
})

test('carried entries are the nearest of each type before the cursor on its own branch', () => {
  const root = chat.append('settings', { model: 'base' })
  const shared = chat.append('agent', {})
  const changed = chat.append('settings', { model: 'new' })
  const first = chat.append('settings', { model: 'cursor' })
  chat.checkout(shared.id)
  const sibling = chat.append('agent', {})
  const second = chat.append('note', 'end')
  const types = ['settings', 'agent', 'settings', 'absent']
  expect(chat.carried(first.id, types)).toEqual([shared, changed])
  expect(chat.carried(second.id, types)).toEqual([root, sibling])
  expect(chat.carried(first.id, ['settings'])).toEqual([changed])
})

test('checking out an earlier entry starts a branch and keeps the old one', () => {
  const ask = chat.append('message', said('user', 'hi'))
  chat.append('settings', { model: 'a/one' })
  const first = chat.append('message', said('assistant', 'first'))

  chat.checkout(ask.id)
  const second = chat.append('message', said('assistant', 'second'))

  expect(chat.messages()).toEqual([said('user', 'hi'), said('assistant', 'second')])
  expect(chat.latest('settings')).toBeUndefined()
  expect(ids(chat.entries())).toContain(first.id)

  chat.checkout(first.id)
  expect(chat.messages()).toEqual([said('user', 'hi'), said('assistant', 'first')])
  expect(chat.latest('settings')?.data).toEqual({ model: 'a/one' })
  expect(ids(chat.path())).not.toContain(second.id)
})

test('a message branches into the other messages sent from the same point, each at its newest entry', () => {
  chat.append('message', said('user', 'hi'))
  const answer = chat.append('message', said('assistant', 'hello'))
  const first = chat.append('message', said('user', 'first try'))
  const firstReply = chat.append('message', said('assistant', 'reply to first'))
  const followUp = chat.append('message', said('user', 'follow-up'))
  expect(chat.forks()).toEqual([])

  chat.checkout(answer.id)
  chat.append('settings', { model: 'a/two' })
  const second = chat.append('message', said('user', 'second try'))
  chat.append('message', said('assistant', 'reply to second'))
  chat.checkout(second.id)
  const retried = chat.append('message', said('assistant', 'retried reply'))

  chat.checkout(firstReply.id)
  const expected = [
    { entry: first.id, leaf: followUp.id },
    { entry: second.id, leaf: retried.id },
  ]
  expect(chat.forks()).toEqual([expected])
})

test('versions at the start of a chat are ordered by when they were sent and land on their newest entry, whatever their ids', () => {
  const first = chat.append('message', said('user', 'first'), { id: 'z-first', at: 1 })
  chat.append('message', said('assistant', 'reply'), { id: 'z-reply', at: 1 })
  chat.checkout(first.id)
  const retried = chat.append('message', said('assistant', 'retried'), { id: 'a-retried', at: 1 })
  chat.checkout(null)
  const second = chat.append('message', said('user', 'second'), { id: 'a-second', at: 1 })

  expect(chat.forks()).toEqual([
    [
      { entry: first.id, leaf: retried.id },
      { entry: second.id, leaf: second.id },
    ],
  ])
})

test('a message sent once is its only version, and tool results sent from the same point are not versions', () => {
  chat.append('message', said('user', 'read it'))
  const call = chat.append('message', { role: 'assistant', content: [{ type: 'tool_call', id: 'call', name: 'read', input: {} }] })
  chat.append('message', { role: 'user', content: [{ type: 'tool_result', callId: 'call', content: [{ type: 'text', text: 'file' }] }] })
  chat.checkout(call.id)
  chat.append('message', said('user', 'do this instead'))

  expect(chat.forks()).toEqual([])
})

test('paging back from the head walks the whole path, one turn at a time', () => {
  const all = [...turn(1), ...turn(2), ...turn(3)]
  const pages: Entry[][] = []
  let page = chat.page(undefined, { entries: 2 })
  pages.push(page.entries)
  while (page.more) {
    page = chat.page(page.entries[0]?.id, { entries: 2 })
    pages.push(page.entries)
  }

  expect(ids(pages.toReversed().flat())).toEqual(ids(all))
  expect(pages.map(found => found[0]?.data)).toEqual([said('user', 'ask 3'), said('user', 'ask 2'), said('user', 'ask 1')])
})

test('catching up from a cursor returns what came after it, until the chat moves to another branch', () => {
  const [ask, , , answer] = turn(1)
  const later = turn(2)

  expect(ids(chat.since(answer!.id)!)).toEqual(ids(later))
  expect(ids(chat.since(answer!.seq)!)).toEqual(ids(later))

  chat.checkout(ask!.id)
  chat.append('message', said('assistant', 'another answer'))
  expect(chat.since(answer!.id)).toBeUndefined()
})

test('a chat open in two runtimes reads what the other one appended', async () => {
  chat.append('message', said('user', 'hi'))
  chat.append('message', said('assistant', 'hello'))
  expect(chat.messages()).toEqual([said('user', 'hi'), said('assistant', 'hello')])

  const other = await startSand([], { home: sand.home })
  const prompt = other.sessions.require(chat.id).append('message', said('user', 'next'))
  await other.stop()

  expect(chat.head).toBe(prompt.id)
  expect(chat.messages()).toEqual([said('user', 'hi'), said('assistant', 'hello'), said('user', 'next')])
})

test('deleting a thread records a tombstone delta without resetting the sync epoch or re-sending unchanged threads', async () => {
  const kept = sand.sessions.thread(sand.home)
  const victim = sand.sessions.thread(sand.home)
  const child = sand.sessions.agent({ parent: victim.id, cwd: sand.home, title: 'helper' })

  const initial = sand.sessions.synced(null, [])
  const initialEpoch = initial.sync.split('.')[0]
  expect(initial.delta).toBe(false)
  expect(initial.removed).toEqual([])
  expect(initial.sessions.map(session => session.id)).toContain(kept.id)

  await sand.sessions.remove(victim.id)

  const after = sand.sessions.synced(initial.sync, [])
  expect(after.delta).toBe(true)
  expect(after.sync.split('.')[0]).toBe(initialEpoch)
  expect(after.sessions).toEqual([])
  expect(after.removed.toSorted()).toEqual([child.id, victim.id].toSorted())

  const steady = sand.sessions.synced(after.sync, [])
  expect(steady.delta).toBe(true)
  expect(steady.sessions).toEqual([])
  expect(steady.removed).toEqual([])
})
