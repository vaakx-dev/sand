import type { Shell } from '@sand/ui-shell/contract'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Browser, BrowserContext } from 'playwright'
import { startSandbox } from './sand'
import { drawer, openAt, screen, state, swipe, tap, touchBrowser, until, type Phone } from './touch'

const tablet = { width: 736, height: 900 }

const flick = { steps: 4, gapMs: 0 }

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser
let context: BrowserContext
let origin: string

beforeAll(async () => {
  sand = await startSandbox()
  ;({ browser, context } = await touchBrowser())
  const { page } = await openAt(context, sand.url, tablet)
  await page.close()
  origin = new URL(sand.url).origin
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

const panelShown = (page: import('playwright').Page) =>
  page.evaluate(() => {
    const panel = document.querySelector('div[aria-label="Fixture panel"]')
    return Boolean(panel && panel.getBoundingClientRect().width > 0)
  })

const roomFor = (page: import('playwright').Page) =>
  page.evaluate(() => {
    const field = [...document.querySelectorAll('textarea[aria-label="Message"]')].find(node => node.getBoundingClientRect().width > 0)
    const panel = document.querySelector('div[aria-label="Fixture panel"]')
    return Boolean(field && panel && field.getBoundingClientRect().right <= panel.getBoundingClientRect().left)
  })

describe('at 736 wide', () => {
  let phone: Phone
  const mid = tablet.height / 2

  beforeAll(async () => {
    phone = await openAt(context, `${origin}/?view=fixture&id=plain`, tablet)
  }, 30_000)
  afterAll(() => phone.page.close())

  test('opening the panel collapses the sidebar into a drawer and closing restores it', async () => {
    const { page } = phone
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })?.showAside('fixture-panel', true))
    expect(await until(() => panelShown(page), shown => shown === true)).toBe(true)
    expect(await until(() => state(page), shown => shown === 'drawer')).toBe('drawer')
    expect(await roomFor(page)).toBe(true)
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })?.showAside('fixture-panel', false))
    expect(await until(() => panelShown(page), shown => shown === false)).toBe(false)
    expect(await until(() => state(page), shown => shown === 'wide')).toBe('wide')
  })

  test('swipes pull the drawer open and push it shut', async () => {
    const { page } = phone
    await page.goto(`${origin}/?view=fixture&id=split`)
    expect(await until(() => state(page), shown => shown === 'drawer')).toBe('drawer')
    await swipe(phone, [60, mid], [400, mid])
    expect(await drawer(page, true)).toBe(true)
    await swipe(phone, [400, mid], [40, mid], flick)
    expect(await drawer(page, false)).toBe(false)
    expect(await screen(page)).toBe('fixture/split')
  })
})

describe('at 1280 wide', () => {
  test('the header button shows and hides the panel beside the chat, and the choice survives a reload', async () => {
    const { page } = await openAt(context, `${origin}/?view=fixture&id=plain`, { width: 1280, height: 800 })
    if (await panelShown(page)) await tap(page, 'Fixture panel')
    expect(await until(() => panelShown(page), shown => shown === false)).toBe(false)
    await tap(page, 'Fixture panel')
    expect(await until(() => panelShown(page), shown => shown === true)).toBe(true)
    expect(await roomFor(page)).toBe(true)
    await page.reload()
    await page.getByText('Fixture plain').waitFor()
    expect(await until(() => panelShown(page), shown => shown === true)).toBe(true)
    await tap(page, 'Fixture panel')
    expect(await until(() => panelShown(page), shown => shown === false)).toBe(false)
    await page.goto(origin)
    expect(await page.getByRole('button', { name: 'Fixture panel' }).count()).toBe(0)
    await page.close()
  })

  test('Escape closes a sheet', async () => {
    const { page } = await openAt(context, origin, { width: 1280, height: 800 })
    await tap(page, 'Open sheet')
    const sheet = page.getByRole('dialog', { name: 'Fixture sheet' })
    await sheet.waitFor()
    await page.keyboard.press('Escape')
    expect(await until(() => sheet.count(), count => count === 0)).toBe(0)
    await page.close()
  })
})
