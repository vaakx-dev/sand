import type { Bots, BotSummary, Job } from '@sand/bots/contract'
import { utcStamp } from '@sand/ical'
import { until } from '@sand/harness/until'
import { expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Kind, KindContext } from '../src/contract'
import { botStateKind } from '../src/kinds/bot-state'
import { calendar } from '../src/kinds/calendar'
import { jsonApi } from '../src/kinds/json-api'
import { rss } from '../src/kinds/rss'
import { page } from '../src/kinds/page'
import { cleanups, serving, watching } from './watching'

const hour = 3_600_000

type Run = ReturnType<typeof watching>

const restarted = async (start: (context: KindContext) => ReturnType<Kind['start']>, state: unknown, settle: (run: Run) => boolean) => {
  const run = watching(state)
  run.started(await start(run.context))
  await run.until(() => settle(run))
  return run
}

const berlin = (ms: number) => {
  const plain = Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO('Europe/Berlin').toPlainDateTime().round('minute')
  return plain.toString({ smallestUnit: 'second' }).replace(/[-:]/g, '')
}

const vevent = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']

test('a calendar announces events starting soon once, then reports new, moved and cancelled ones', async () => {
  const now = Date.now()
  const tomorrow = Temporal.Now.plainDateISO().add({ days: 1 })
  const day = (date: Temporal.PlainDate) => date.toString().replace(/-/g, '')
  const standup = [now + 2 * hour, now + 26 * hour].map(berlin)
  const standupLines = vevent('UID:standup-1', 'SUMMARY:Standup', `DTSTART;TZID=Europe/Berlin:${standup[0]}`, 'DURATION:PT15M', 'RRULE:FREQ=DAILY;COUNT=5')
  const offsite = vevent('UID:offsite-1', 'SUMMARY:Team offsite', 'LOCATION:Harbour hall', `DTSTART;VALUE=DATE:${day(tomorrow)}`, `DTEND;VALUE=DATE:${day(tomorrow.add({ days: 1 }))}`)
  const review = (at: number) => vevent('UID:review-1', 'SUMMARY:Budget review', `DTSTART:${utcStamp(at)}`, `DTEND:${utcStamp(at + hour)}`)
  const past = vevent('UID:past-1', 'SUMMARY:Old retro', `DTSTART:${utcStamp(now - 48 * hour)}`, `DTEND:${utcStamp(now - 47 * hour)}`)
  let events = [...standupLines, ...offsite, ...review(now + 5 * 24 * hour), ...past]
  const feed = serving(() => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n'), 'text/calendar')
  const options = calendar.input.parse({ source: feed.url.replace('http', 'webcal'), lookahead_hours: 30 })
  const start = (context: KindContext) => calendar.start(options, context)

  const first = await restarted(start, undefined, run => run.changes.length >= 3)
  expect(first.changes.map(change => change.summary.split(' starts ')[0]).sort()).toEqual(['Standup', 'Standup', 'Team offsite'])
  expect(first.changes.find(change => change.summary.startsWith('Team offsite'))?.detail).toContain('Where: Harbour hall')

  const quiet = await restarted(start, first.context.state, run => run.context.state !== first.context.state)
  expect(quiet.changes).toEqual([])

  const skipped = vevent('UID:standup-1', 'SUMMARY:Standup', `RECURRENCE-ID;TZID=Europe/Berlin:${standup[1]}`, `DTSTART;TZID=Europe/Berlin:${standup[1]}`, 'DURATION:PT15M', 'STATUS:CANCELLED')
  const lunch = vevent('UID:lunch-1', 'SUMMARY:Lunch', `DTSTART:${utcStamp(now + 72 * hour)}`, `DTEND:${utcStamp(now + 73 * hour)}`)
  events = [...standupLines, ...skipped, ...review(now + 6 * 24 * hour), ...lunch]
  const later = await restarted(start, quiet.context.state, run => run.context.state !== quiet.context.state)
  expect(later.changes.map(change => change.summary.split(',')[0]).sort()).toEqual(['Cancelled: Standup', 'Cancelled: Team offsite', 'Changed: Budget review', 'New event: Lunch'])
})

test('a calendar reads an .ics file', async () => {
  const path = join(tmpdir(), `sand-watch-${crypto.randomUUID()}.ics`)
  await Bun.write(path, ['BEGIN:VCALENDAR', ...vevent('UID:call-1', 'SUMMARY:Supplier call', `DTSTART:${utcStamp(Date.now() + hour)}`, 'DURATION:PT30M'), 'END:VCALENDAR'].join('\n'))
  const run = await restarted(context => calendar.start(calendar.input.parse({ source: path }), context), undefined, run => run.changes.length === 1)
  expect(run.changes[0]!.summary).toStartWith('Supplier call starts ')
  await Bun.file(path).delete()
})

test('a page streamed past 2 MB and a calendar file over 2 MB fail with a clear error instead of being read whole', async () => {
  const chunk = new Uint8Array(256 * 1024).fill(97)
  let sent = 0
  const listener = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            sent++
            if (sent > 64) return controller.close()
            controller.enqueue(chunk)
          },
        }),
      ),
  })
  cleanups.push(() => listener.stop(true))
  const url = `http://127.0.0.1:${listener.port}/huge`
  const pageRun = watching()
  pageRun.started(await page.start(page.input.parse({ url }), pageRun.context))
  await until(() => pageRun.errors.length === 1)
  expect(String(pageRun.errors[0])).toContain(`${url} is over 2 MB, too big to watch`)
  expect(sent).toBeLessThan(64)

  const path = join(tmpdir(), `sand-watch-${crypto.randomUUID()}.ics`)
  cleanups.push(() => rmSync(path, { force: true }))
  await Bun.write(path, 'x'.repeat(3 * 1024 * 1024))
  const fileRun = watching()
  fileRun.started(await calendar.start(calendar.input.parse({ source: path }), fileRun.context))
  await until(() => fileRun.errors.length === 1)
  expect(String(fileRun.errors[0])).toContain(`${path} is over 2 MB, too big to watch`)
})

test('a JSON API reports changes to the values at its paths and sends its headers', async () => {
  let body: unknown = { status: { state: 'ok' }, items: [{ id: 1, name: 'alpha' }, { id: 2, name: 'beta' }] }
  const api = serving(() => JSON.stringify(body), 'application/json')
  const options = jsonApi.input.parse({ url: api.url, paths: ['status.state', 'items[*].id', '$.items[0].name', 'gone.key'], headers: { 'x-api-key': 'test-key' } })
  const start = (context: KindContext) => jsonApi.start(options, context)

  const first = await restarted(start, undefined, run => run.context.state !== undefined)
  expect(first.changes).toEqual([])
  expect(api.requests[0]!.get('x-api-key')).toBe('test-key')

  body = { status: { state: 'down' }, items: [{ id: 2, name: 'beta' }, { id: 3, name: 'gamma' }] }
  const second = await restarted(start, first.context.state, run => run.changes.length === 1)
  expect(second.changes[0]!.summary).toBe(`3 values changed at ${new URL(api.url).host}`)
  expect(second.changes[0]!.detail).toBe('status.state: "ok" → "down"\nitems[*].id:\n+ 3\n- 1\n$.items[0].name: "alpha" → "beta"')

  body = { status: { state: 'up' }, items: [{ id: 2, name: 'beta' }, { id: 3, name: 'gamma' }] }
  const third = await restarted(start, second.context.state, run => run.changes.length === 1)
  expect(third.changes[0]!.summary).toBe('status.state changed to "up"')
})

test('a JSON API rejects paths it cannot read', () => {
  const parsed = (path: string) => jsonApi.input.safeParse({ url: 'http://127.0.0.1/', paths: [path] }).success
  expect(['a.b[0].c', 'items[*].id', '$.a["odd key"]'].map(parsed)).toEqual([true, true, true])
  expect(['a..b', 'a[x]', 'a[0]b', ''].map(parsed)).toEqual([false, false, false, false])
})

const rssFeed = (items: string[]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Harbour News</title>${items.join('')}</channel></rss>`

const rssItem = (id: string, title: string) =>
  `<item><title><![CDATA[${title}]]></title><link>https://news.example/${id}</link><guid>${id}</guid><description>&lt;p&gt;About ${id} &amp; more&lt;/p&gt;</description></item>`

test('an RSS feed reports only new items, oldest first, filtered by title', async () => {
  let items = [rssItem('a1', 'Release 1.0 out')]
  const feed = serving(() => rssFeed(items), 'application/rss+xml')
  const start = (match?: string) => (context: KindContext) => rss.start(rss.input.parse({ url: feed.url, match }), context)

  const first = await restarted(start(), undefined, run => run.context.state !== undefined)
  expect(first.changes).toEqual([])

  items = [rssItem('a3', 'Release 1.1 out'), rssItem('a2', 'Weekly digest'), ...items]
  const second = await restarted(start(), first.context.state, run => run.changes.length === 2)
  expect(second.changes.map(({ summary, from, key }) => ({ summary, from, key }))).toEqual([
    { summary: 'Weekly digest', from: 'Harbour News', key: 'a2' },
    { summary: 'Release 1.1 out', from: 'Harbour News', key: 'a3' },
  ])
  expect(second.changes[0]!.detail).toBe('https://news.example/a2\n\nAbout a2 & more')

  items = [rssItem('a5', 'Weekly digest 2'), rssItem('a4', 'release 1.2 out'), ...items]
  const filtered = await restarted(start('^release'), second.context.state, run => run.changes.length === 1)
  expect(filtered.changes.map(change => change.summary)).toEqual(['release 1.2 out'])
})

test('an Atom feed uses entry ids and alternate links', async () => {
  let entries: string[] = []
  const entry = (id: string) => `<entry><id>urn:post:${id}</id><title type="html">Post ${id}</title><link rel="self" href="https://blog.example/api/${id}"/><link href="https://blog.example/${id}"/><updated>2026-11-0${id}T10:00:00Z</updated></entry>`
  const feed = serving(() => `<feed xmlns="http://www.w3.org/2005/Atom"><title>Field notes</title>${entries.join('')}</feed>`, 'application/atom+xml')
  const start = (context: KindContext) => rss.start(rss.input.parse({ url: feed.url }), context)

  const first = await restarted(start, undefined, run => run.context.state !== undefined)
  entries = [entry('2')]
  const second = await restarted(start, first.context.state, run => run.changes.length === 1)
  expect(second.changes[0]).toEqual({ at: Date.parse('2026-11-02T10:00:00Z'), from: 'Field notes', key: 'urn:post:2', summary: 'Post 2', detail: 'https://blog.example/2' })
})

const job = (over: Partial<Job>): Job => ({ id: 'job-1', bot: 'bot-1', title: 'Inbox sweep', goal: 'Sort mail', done: 'Inbox empty', paused: false, status: 'on', runs: [], created: 1, updated: 1, ...over })

const botAt = (over: Partial<BotSummary>): BotSummary => ({
  id: 'bot-1',
  name: 'Pebble',
  initial: 'P',
  color: 'sky',
  computer: 'none',
  projects: [],
  paused: false,
  budget: null,
  folderId: null,
  parent: null,
  domain: '',
  turnsPerHour: null,
  turnsPerDay: null,
  tokensPerHour: null,
  tokensPerDay: null,
  model: null,
  effort: null,
  speed: null,
  created: 1,
  updated: 1,
  folder: '',
  subagents: [],
  background: [],
  talked: 0,
  status: 'idle',
  spent: 0,
  spentOwn: 0,
  jobs: [job({})],
  ...over,
})

test('a bot-state watch reports status, hold, job runs, questions and spend, then ends when the bot goes', async () => {
  let current = botAt({})
  const changeListeners = new Set<(bot: BotSummary) => void>()
  const removeListeners = new Set<(id: string) => void>()
  const listen = <T,>(set: Set<T>) => (listener: T) => {
    set.add(listener)
    return () => void set.delete(listener)
  }
  const found = { get: (id: string) => (id === current.id ? current : undefined) } as Pick<Bots, 'get'> as Bots
  const kind = botStateKind(found, { change: listen(changeListeners), remove: listen(removeListeners) })
  const publish = (next: BotSummary) => {
    current = next
    for (const listener of changeListeners) listener(next)
  }

  expect(() => kind.start(kind.input.parse({ bot: 'bot-404' }), watching().context)).toThrow('No bot bot-404')

  const run = watching()
  run.started(await kind.start(kind.input.parse({ bot: 'bot-1', follow: ['status', 'hold', 'jobs', 'spend'], spend_step: 5 }), run.context))
  expect(run.changes).toEqual([])

  publish(botAt({ status: 'working', spent: 2 }))
  publish(botAt({ status: 'idle', spent: 6, jobs: [job({ runs: [{ entry: 'e1', at: 10, outcome: 'done', summary: 'Filed 4 mails' }] })] }))
  publish(botAt({ status: 'idle', spent: 6, hold: 'paused', jobs: [job({ status: 'needs', ask: { question: 'Delete the old folder?', entry: 'e2' }, runs: [{ entry: 'e1', at: 10, outcome: 'done', summary: 'Filed 4 mails' }] })] }))
  expect(run.changes.map(change => change.summary)).toEqual([
    'Pebble is now working',
    'Pebble is now idle',
    'Pebble has spent $5.00 this month',
    'Pebble ran “Inbox sweep”: done, Filed 4 mails',
    'Pebble was paused',
    '“Inbox sweep” needs the user: Delete the old folder?',
  ])

  const resumed = watching(run.context.state)
  resumed.started(await kind.start(kind.input.parse({ bot: 'bot-1', follow: ['jobs'] }), resumed.context))
  expect(resumed.changes).toEqual([])
  publish(botAt({ status: 'working', jobs: [] }))
  expect(resumed.changes.map(change => change.summary)).toEqual(['Pebble no longer has the job “Inbox sweep”'])

  for (const listener of removeListeners) listener('bot-1')
  expect(resumed.changes.at(-1)?.summary).toBe('Pebble was removed')
  expect(resumed.finished()).toBe(true)
})
