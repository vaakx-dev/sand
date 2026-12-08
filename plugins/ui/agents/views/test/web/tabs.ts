import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright'
import { openBot, startSandbox } from './sandbox'

interface Seeded {
  idle: string
  reminder: string
}

const seed = {
  imports: `import { agents } from '@sand/agents/contract'
import { agentSchedules } from '@sand/agent-schedule/contract'`,
  inject: 'agents, agentSchedules',
  body: `const idle = ctx.agents.create({ role: 'bot', name: 'Idle' })
    const reminder = ctx.agents.create({ role: 'bot', name: 'Reminder' })
    await ctx.agentSchedules.add({ kind: 'routine', agentId: reminder.id, name: 'Water the plants', repeat: '0 9 * * 1-5', zone: 'UTC', if_missed: 'skip', instructions: 'Remind me to water the plants' })
    return { idle: idle.id, reminder: reminder.id }`,
}

let sand: Awaited<ReturnType<typeof startSandbox<Seeded>>>
let browser: Browser
let page: Page

beforeAll(async () => {
  sand = await startSandbox<Seeded>(seed)
  browser = await chromium.launch()
  page = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' })).newPage()
  await page.goto(sand.url)
  await page.getByRole('button', { name: 'New thread' }).first().waitFor()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('a bot opens directly on its tab-free chat with floating Details and a Memory tab in the Side panel', async () => {
  await openBot(page, sand.seeded.idle)
  await page.getByRole('textbox').first().waitFor()
  expect(await page.getByRole('radiogroup', { name: 'View' }).count()).toBe(0)
  const details = page.locator('[data-part="aside"][aria-label="Details"]')
  await details.waitFor()
  expect(await details.getByRole('radiogroup', { name: 'Role' }).count()).toBe(0)
  await details.getByRole('button', { name: 'Edit', exact: true }).click()
  await details.getByRole('radiogroup', { name: 'Role' }).waitFor()
  expect(await details.getByText('Internal bots').count()).toBe(0)
  await details.locator('button[title="Back to Details"]').click()
  expect(await details.getByRole('radiogroup', { name: 'Role' }).count()).toBe(0)
  await page.getByRole('button', { name: 'Side panel', exact: true }).first().click()
  const aside = page.locator('[data-part="aside"][aria-label="Side panel"]')
  await aside.getByRole('tab', { name: 'Memory', exact: true }).waitFor()
  await aside.getByRole('tab', { name: 'Memory', exact: true }).click()
  await aside.getByRole('button', { name: 'Add memory' }).waitFor()
}, 30_000)

test('a bot with a routine lists it under Schedules in the Tasks tab', async () => {
  await openBot(page, sand.seeded.reminder)
  const aside = page.locator('[data-part="aside"][aria-label="Side panel"]')
  if (!(await aside.isVisible())) await page.getByRole('button', { name: 'Side panel', exact: true }).first().click()
  await aside.getByRole('tab', { name: 'Tasks', exact: true }).click()
  await aside.getByText('Water the plants').first().waitFor()
}, 30_000)
