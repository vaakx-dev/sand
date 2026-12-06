import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright'
import { startSandbox } from './sandbox'

const seed = {
  imports: `import { agents } from '@sand/agents/contract'`,
  inject: 'agents',
  body: `ctx.agents.create({ role: 'bot', name: 'Scout' })
    const harbor = ctx.agents.create({ role: 'bot', name: 'Harbor', group: 'Work' })
    ctx.agents.create({ role: 'bot', name: 'Ledger', group: 'Work' })
    const watcher = ctx.agents.create({ role: 'sub', parent: harbor.id, name: 'Watch the tides', model: 'replay/script' })
    void ctx.agents.send(watcher.id, 'Watch the tides')
    return {}`,
}

let sand: Awaited<ReturnType<typeof startSandbox<object>>>
let browser: Browser
let page: Page

const heading = (name: string) => page.locator(`button[data-folder="${name}"]`)

const folder = (name: string) => heading(name).locator('xpath=..')

beforeAll(async () => {
  sand = await startSandbox<object>(seed, { replies: '[[{ type = "hold" }]]' })
  browser = await chromium.launch()
  page = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' })).newPage()
  await page.goto(sand.url)
  await heading('Work').waitFor()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('a bot with a working subagent stays in its folder with its working count, and bots have no Working group', async () => {
  await folder('Work').getByText('1 agent working').waitFor()
  expect(await folder('Work').textContent()).toContain('Harbor')
  expect(await folder('Work').textContent()).toContain('Ledger')
  expect(await page.getByRole('heading', { name: 'Working' }).count()).toBe(0)
}, 30_000)

test('a folder folds on this device, shows how many of its bots work while folded, and stays folded after a reload', async () => {
  await heading('Work').click()
  expect(await heading('Work').getAttribute('aria-expanded')).toBe('false')
  await heading('Work').getByText('1 working').waitFor()
  expect(await folder('Work').textContent()).not.toContain('Harbor')

  await page.reload()
  await heading('Work').waitFor()
  expect(await heading('Work').getAttribute('aria-expanded')).toBe('false')

  await heading('Work').click()
  await folder('Work').getByText('Harbor').waitFor()
  expect(await heading('Work').getByText('1 working').count()).toBe(0)
}, 30_000)
