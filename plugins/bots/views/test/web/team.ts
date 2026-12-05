import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright'
import { openBot, startSandbox } from './sandbox'

interface Seeded {
  lead: string
  tide: string
}

const seed = {
  imports: `import { bots } from '@sand/bots/contract'
import { sessions } from '@sand/chats/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { backgroundJobs } from '@sand/jobs/contract'
import { memory } from '@sand/memory/contract'
import { runtimeProjectCreate } from '@sand/project/contract'`,
  inject: 'bots, sessions, hostChannel, backgroundJobs, memory',
  body: `const folder = join(ctx.paths.home, 'code', 'harbor')
    mkdirSync(folder, { recursive: true })
    const project = (await ctx.hostChannel.call(runtimeProjectCreate, { folder, name: 'harbor' })).project
    ctx.bots.create({ name: 'Scout' })
    const lead = ctx.bots.create({ name: 'Atlas', projects: [project] })
    const crew = [
      ['Anchor', 'Mooring plans and berth bookings'],
      ['Beacon', 'Night lights and signal checks'],
      ['Buoy', 'Channel markers'],
      ['Compass', 'Route planning'],
      ['Dock', 'Dock maintenance'],
      ['Ferry', 'Ferry timetables'],
      ['Galley', 'Crew meals and supplies'],
      ['Helm', 'Steering drills'],
      ['Jetty', 'Jetty repairs'],
      ['Keel', 'Hull inspections'],
      ['Lantern', 'Lamp inventory'],
      ['Mast', 'Rigging and masts'],
      ['Pier', 'Pier permits'],
      ['Quay', 'Quay fees'],
      ['Rudder', 'Rudder servicing'],
      ['Sail', 'Sail lofts'],
      ['Tide', 'Tide tables and forecasts'],
      ['Tiller', 'Small boat training'],
      ['Wharf', 'Cargo schedules'],
      ['Cove', 'Visitor moorings'],
    ].map(([name, domain]) => ctx.bots.create({ name, domain, parent: lead.id }))
    const named = name => crew.find(bot => bot.name === name)
    ctx.bots.update(named('Keel').id, { paused: true }, { kind: 'user' })
    const job = ctx.bots.jobs.create(named('Mast').id, { title: 'Rigging check', goal: 'Check the rigging', done: 'Every line checked' })
    ctx.bots.jobs.report(job.id, { outcome: 'needs', summary: 'Found a frayed line', question: 'Replace the halyard now or after the race?' })
    const parent = ctx.sessions.require(named('Tide').id)
    ctx.backgroundJobs.start({
      parent,
      label: 'Watch the tides',
      command: 'tail -f tides.log',
      cwd: parent.cwd,
      work: signal => new Promise(resolve => signal.addEventListener('abort', () => resolve('stopped'))),
      outlives: () => false,
      read: () => '',
      output: () => '',
    })
    const now = Date.now()
    const entry = (id, kind, topic, text, extra = {}) => ({
      id, kind, topic, text, source: 'agent', created: now, updated: now, verifiedAt: now, ttlDays: null,
      supersedes: null, conflicts: null, status: 'active', trigger: null, tasks: [], ...extra,
    })
    const entries = [
      entry('tide0001', 'rule', 'units', 'Give tide heights in metres.'),
      entry('tide0002', 'pointer', 'tables', 'Tide tables live in harbor/tides.csv.', { status: 'stale' }),
      entry('tide0003', 'decision', 'forecast', 'Forecasts come from the north station.'),
      entry('tide0004', 'decision', 'forecast', 'Forecasts come from the south station.', { conflicts: 'tide0003' }),
      entry('tide0005', 'observation', 'spring', 'Spring tides run high in March.', { status: 'candidate' }),
    ]
    for (let tries = 0; ; tries++) {
      try {
        await ctx.memory.merge({ space: 'bot', id: named('Tide').id }, entries)
        break
      } catch (error) {
        if (tries > 100) throw error
        await Bun.sleep(100)
      }
    }
    return { lead: lead.id, tide: named('Tide').id }`,
}

let sand: Awaited<ReturnType<typeof startSandbox<Seeded>>>
let browser: Browser
let page: Page

const group = (name: string) => page.getByRole('heading', { name: new RegExp(`^${name}\\b`) }).locator('xpath=..')

const members = () => page.locator('[data-member]')

const member = (name: string) => page.locator('[data-member]', { hasText: name })

const shownCount = (count: number) => page.waitForFunction(expected => document.querySelectorAll('[data-member]').length === expected, count)

beforeAll(async () => {
  sand = await startSandbox<Seeded>(seed)
  browser = await chromium.launch()
  page = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' })).newPage()
  await page.goto(sand.url)
  await group('Projects').getByText('Atlas').waitFor()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('the sidebar splits plain bots from Projects, keeps Team Leads out, and rolls their waiting up to the Project as with the team, not needing the user', async () => {
  expect(await group('Bots').textContent()).toContain('Scout')
  expect(await group('Bots').textContent()).not.toContain('Atlas')
  await group('Projects').locator('[title="With the team"]').waitFor()
  expect(await group('Projects').locator('[title="Needs you"]').count()).toBe(0)
  const sidebar = await page.locator('[data-part="sidebar"]').first().textContent()
  for (const name of ['Tide', 'Mast', 'Keel']) expect(sidebar).not.toContain(name)
}, 30_000)

test("a Project's Team lists every Team Lead, never as needing the user, and narrows by search and status", async () => {
  await openBot(page, sand.seeded.lead, 'team')
  await members().nth(19).waitFor()
  expect(await members().count()).toBe(20)
  expect(await page.locator('[data-part="main"]').getByText('Needs you').count()).toBe(0)
  expect(await member('Mast').textContent()).toContain('With Atlas')

  await page.getByLabel('Search Team Leads').fill('hull')
  await shownCount(1)
  expect(await members().first().textContent()).toContain('Keel')

  await page.getByLabel('Search Team Leads').fill('')
  const filter = page.getByRole('radiogroup', { name: 'Filter' })
  await filter.getByRole('radio', { name: 'Held' }).click()
  await shownCount(1)
  expect(await members().first().textContent()).toContain('Keel')

  await filter.getByRole('radio', { name: 'To check' }).click()
  await shownCount(1)
  expect(await members().first().textContent()).toContain('Tide')
  await filter.getByRole('radio', { name: 'All' }).click()
  await shownCount(20)
}, 30_000)

test("a Team Lead opens on its memory, where dropping an entry can be undone, and goes back to its Project's Team", async () => {
  await member('Tide').click()
  await page.getByRole('radio', { name: 'Memory', checked: true }).waitFor()
  const stale = page.locator('[data-entry="tide0002"]')
  await stale.getByText('Stale').waitFor()
  await page.locator('[data-entry="tide0004"]').getByText('Conflicts').waitFor()

  await stale.getByRole('button', { name: 'Drop tables' }).click()
  await stale.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Undo' }).click()
  await stale.waitFor()

  await page.getByRole('button', { name: 'Back' }).first().click()
  await members().nth(19).waitFor()
}, 30_000)

test('New Team Lead creates one under the Project and opens it', async () => {
  await page.getByRole('button', { name: 'New Team Lead' }).click()
  await page.getByLabel('Name').fill('Spar')
  await page.getByLabel('Domain').fill('Spare parts')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('radio', { name: 'Memory', checked: true }).waitFor()
  await page.getByRole('button', { name: 'Back' }).first().click()
  await member('Spar').waitFor()
  expect(await members().count()).toBe(21)
}, 30_000)
