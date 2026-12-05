import { botCreate, botList, bots, jobCreate, jobReport, jobUpdate, morningEntry } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, setSystemTime, test } from 'bun:test'

let sand: Sand

afterEach(async () => {
  await sand.stop()
  setSystemTime()
})

const at = (iso: string) => Date.parse(iso)

const until = async (done: () => Promise<boolean>) => {
  for (let tries = 0; tries < 500 && !(await done()); tries++) await Bun.sleep(10)
  expect(await done()).toBe(true)
}

test('each morning a bot with jobs sums them up in its chat, what needs the user first, and a bot without jobs posts nothing', async () => {
  setSystemTime(at('2026-11-17T07:59:00'))
  sand = await startSand([], { plugins: ['automation/schedules', 'bots/bots', 'bots/morning'] })
  const { ask } = sand
  const ferry = await ask(botCreate, { name: 'Ferry' })
  const juno = await ask(botCreate, { name: 'Juno' })
  const job = (title: string) => ask(jobCreate, { bot: ferry.id, title, goal: `${title} goal.`, done: `${title} done.` })
  const triage = await job('CI triage')
  const datasheets = await job('Datasheet watch')
  const notes = await job('Release notes')
  const quiet = await job('Dependency bumps')
  await ask(jobReport, { job: triage.id, outcome: 'done', summary: 'Fixed 2 failures, opened PR #412' })
  await ask(jobReport, { job: triage.id, outcome: 'nothing' })
  await ask(jobReport, { job: datasheets.id, outcome: 'needs', summary: 'TPS62840 rev. C', question: 'Keep the part or switch?' })
  await ask(jobUpdate, { job: notes.id, patch: { paused: true } })

  setSystemTime(at('2026-11-17T08:00:00'))
  await until(async () => (await ask(botList, {})).some(bot => bot.morning))

  const [ferryNow, junoNow] = [ferry, juno].map(bot => sand.app.get(bots)!.get(bot.id)!)
  expect(ferryNow!.morning).toMatchObject({
    lines: [
      { job: datasheets.id, status: 'needs', text: 'Keep the part or switch?' },
      { job: triage.id, status: 'on', text: 'Fixed 2 failures, opened PR #412' },
      { job: quiet.id, status: 'on', text: 'No runs since yesterday' },
      { job: notes.id, status: 'paused', text: '' },
    ],
  })
  expect(sand.sessions.entriesIn(ferry.id, morningEntry)).toHaveLength(1)
  expect(junoNow!.morning).toBeUndefined()
})

test("a Team Lead posts no morning of its own: its jobs join its Project Lead's, named, and a paused Team Lead's stay out", async () => {
  setSystemTime(at('2026-11-17T07:59:00'))
  sand = await startSand([], { plugins: ['automation/schedules', 'bots/bots', 'bots/morning'] })
  const { ask } = sand
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const tests = await ask(botCreate, { name: 'Tests', parent: atlas.id, paused: true })
  const job = (bot: string, title: string) => ask(jobCreate, { bot, title, goal: `${title} goal.`, done: `${title} done.` })
  const release = await job(atlas.id, 'Release plan')
  const guides = await job(docs.id, 'Setup guide')
  await job(tests.id, 'Flaky tests')
  await ask(jobReport, { job: release.id, outcome: 'done', summary: 'Drafted the 2.0 plan' })
  await ask(jobReport, { job: guides.id, outcome: 'needs', summary: 'Two installers', question: 'Document both installers?' })

  setSystemTime(at('2026-11-17T08:00:00'))
  await until(async () => (await ask(botList, {})).some(bot => bot.morning))

  expect(sand.app.get(bots)!.get(atlas.id)!.morning!.lines).toEqual([
    { job: release.id, title: 'Release plan', status: 'on', text: 'Drafted the 2.0 plan' },
    { job: guides.id, title: 'Setup guide', status: 'on', text: 'Two installers', from: { bot: docs.id, name: 'Docs' } },
  ])
  expect(sand.sessions.entriesIn(docs.id, morningEntry)).toEqual([])
  expect(sand.sessions.entriesIn(tests.id, morningEntry)).toEqual([])
})
