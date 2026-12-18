import type { Advanced, Settings } from '@sand/settings/contract'
import type { Shell } from '@sand/ui-shell/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type Browser, chromium, type Page } from 'playwright'
import type { FeatureState } from '../../src/contract'
import { startSandbox } from '@sand/harness/sandbox'

declare global {
  interface Window {
    sand: {
      scopes(): { kind: string; name: string; status: string }[]
      settled(): Promise<void>
      get<T>(token: { id: string }): T | undefined
    }
  }
}

interface Combo {
  name: string
  off?: string[]
  pages?: string[]
  absent?: string[]
  exact?: boolean
}

const core = ['threads', 'phone', 'pcs', 'notifications', 'updates']

const addons = ['git', 'terminal', 'calendar', 'connections', 'logins', 'computers', 'logbook', 'guesses', 'stash', 'math', 'mcp', 'outside']

const topLevel = [...core, ...addons]

const kernelPages = ['Add-ons', 'Core features', 'Plugins']

const fillingShell = ['threads', 'calendar']

const alone = (id: string, pages: string[] = []): Combo => ({
  name: `only ${id}`,
  off: topLevel.filter(other => other !== id),
  pages: [...kernelPages, ...pages],
  exact: !pages.length,
})

const combos: Combo[] = [
  { name: 'a new install', pages: ['Models', 'Saved Folders', 'Devices', 'Notifications', 'Updates'], absent: ['Connections'] },
  { name: 'kernel only', off: topLevel, pages: kernelPages, exact: true },
  alone('threads', ['Models', 'Saved Folders']),
  alone('connections', ['Connections']),
  alone('computers', ['Models']),
  alone('phone', ['Devices']),
  alone('notifications', ['Notifications']),
  alone('outside'),
  alone('updates', ['Updates']),
  { name: 'threads with coding', off: topLevel.filter(id => id !== 'threads' && id !== 'git') },
]

const chosen = (off: string[]) => [...topLevel.map(id => `${id} = ${!off.includes(id)}`), ...off.filter(id => !topLevel.includes(id)).map(id => `${id} = false`)]

const withModel = '[features]\n\n[[plugins.replay.sources]]\nid = "replay"\nmodels = ["script"]\nreplies = []\n'

const together = 3
let running = 0
const waiting: (() => void)[] = []

const slot = async () => {
  if (running >= together) await new Promise<void>(resolve => waiting.push(resolve))
  running++
  return {
    [Symbol.dispose]() {
      running--
      waiting.shift()?.()
    },
  }
}

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch()
})

afterAll(() => browser?.close())

const settle = async (page: Page) => {
  await page.waitForFunction(() => window.sand?.get<FeatureState>({ id: 'featureState' })?.on('threads') !== undefined, undefined, { timeout: 30_000 })
  await page.evaluate(() => window.sand?.get<{ load(): Promise<void> }>({ id: 'deferredExtensions' })?.load())
  await page.waitForFunction(() => window.sand?.get<Settings>({ id: 'settings' }) !== undefined, undefined, { timeout: 30_000 })
  await page.evaluate(() => window.sand.settled())
}

const stuck = (page: Page) =>
  page.evaluate(() =>
    window.sand
      .scopes()
      .filter(scope => scope.kind === 'plugin' && (scope.status === 'failed' || scope.status === 'pending'))
      .map(scope => `${scope.name} ${scope.status}`),
  )

const shown = (page: Page) => page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })?.pages().flatMap(found => (found.id.startsWith('addon:') ? [] : [found.label])) ?? [])

const shellState = (page: Page) => page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })?.state())

const visitAll = async (page: Page) => {
  const pages = await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })?.pages().map(({ id, label }) => ({ id, label })) ?? [])
  for (const { id, label } of pages) {
    await page.evaluate(found => window.sand.get<Settings>({ id: 'settings' })?.open(found), id)
    await page.locator('[data-part="settings"]').getByRole('heading', { name: label, exact: true, level: 1 }).waitFor()
  }
  await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })?.close())
}

const logProblems = (log: string) => log.split(/\r?\n/).filter(line => /error|did not load|waiting for|nothing answers/i.test(line))

for (const combo of combos)
  test.concurrent(
    combo.name,
    async () => {
      using _capacity = await slot()
      await using sand = await startSandbox(combo.off ? `[features]\n${chosen(combo.off).join('\n')}\n` : '')
      await using context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const pairing = await context.newPage()
      await pairing.goto(sand.url)
      await settle(pairing)
      await pairing.close()

      const page = await context.newPage()
      const errors: string[] = []
      page.on('console', message => message.type() === 'error' && errors.push(message.text()))
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(new URL('/', sand.url).href)
      await settle(page)

      const pages = await shown(page)
      expect(await shellState(page)).toBe('wide')
      for (const label of combo.pages ?? []) expect(pages).toContain(label)
      for (const label of combo.absent ?? []) expect(pages).not.toContain(label)
      if (combo.exact) expect(pages.toSorted()).toEqual(combo.pages?.toSorted() ?? [])

      await visitAll(page)
      if (fillingShell.every(id => combo.off?.includes(id))) {
        await page.getByText('No features are on.').waitFor()
        await page.getByRole('button', { name: 'Settings' }).first().waitFor()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForFunction(() => window.sand.get<Shell>({ id: 'shell' })?.state() === 'phone')
        await page.getByText('No features are on.').waitFor()
        await page.addLocatorHandler(page.getByRole('button', { name: 'Skip for now' }), skip => skip.click())
        await page.getByRole('button', { name: 'Show the sidebar' }).click()
        await page.getByRole('button', { name: 'Settings' }).first().waitFor()
      } else expect(await page.getByText('No features are on.').count()).toBe(0)
      await page.evaluate(() => window.sand.settled())

      expect(await stuck(page)).toEqual([])
      expect(errors).toEqual([])
      expect(logProblems(await sand.log())).toEqual([])
    },
    180_000,
  )

test('the Devices clock runs only while the paired page shows Devices', async () => {
  using _capacity = await slot()
  await using sand = await startSandbox(`[features]\n${chosen(alone('phone').off!).join('\n')}\n`)
  await using page = await browser.newPage()
  await page.addInitScript(() => {
    const intervals = new Set<number>()
    const browser: Window = window
    const start = browser.setInterval.bind(browser)
    const stop = browser.clearInterval.bind(browser)
    browser.setInterval = (handler, ms, ...args) => {
      const id = start(handler, ms, ...args)
      if (ms === 1000) intervals.add(id)
      return id
    }
    browser.clearInterval = id => {
      if (typeof id === 'number') intervals.delete(id)
      stop(id)
    }
    Object.defineProperty(window, 'secondTimers', { get: () => intervals.size })
  })
  await page.goto(sand.url)
  await settle(page)
  const count = () => page.evaluate(() => Reflect.get(window, 'secondTimers'))
  expect(await count()).toBe(0)
  await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })!.open('devices'))
  await page.getByText('Phones and browsers', { exact: true }).first().waitFor()
  await page.waitForFunction(() => Reflect.get(window, 'secondTimers') === 1)
  await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })!.close())
  await page.locator('[data-part="settings"]').waitFor({ state: 'detached' })
  expect(await count()).toBe(0)
}, 90_000)

test.concurrent(
  'turning a feature off reloads the page without errors from the old one',
  async () => {
    using _capacity = await slot()
    await using sand = await startSandbox(withModel)
    await using context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('console', message => message.type() === 'error' && errors.push(message.text()))
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(sand.url)
    await settle(page)
    await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })?.open('features-core'))
    await page.getByRole('switch', { name: 'Advanced controls', exact: true }).click()
    expect(await page.evaluate(() => localStorage.getItem('sand.advanced'))).toBe('on')
    await page.getByRole('switch', { name: 'Threads', exact: true }).click()
    const reloaded = page.waitForEvent('load', { timeout: 60_000 })
    await page.getByRole('button', { name: 'Turn off' }).click()
    await reloaded
    await settle(page)

    expect(await page.evaluate(() => window.sand.get<Advanced>({ id: 'advanced' })?.on())).toBe(true)
    expect(await page.evaluate(() => window.sand.get<FeatureState>({ id: 'featureState' })?.on('threads'))).toBe(false)
    expect(errors).toEqual([])
    expect(logProblems(await sand.log())).toEqual([])
  },
  180_000,
)
