import type { Kit } from '@sand/ui-kit/contract'
import type { Shell, ShellRow } from '@sand/ui-shell/contract'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Browser, BrowserContext } from 'playwright'
import { startSandbox } from './sand'
import { drag, drawer, finger, openAt, phones, screen, state, swipe, tap, touchBrowser, until, type Phone } from './touch'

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

const asideShown = (page: import('playwright').Page) =>
  page.evaluate(() => {
    const card = document.querySelector('div[aria-label="Fixture details"]')
    return Boolean(card && card.getBoundingClientRect().width > 0)
  })

const roomFor = (page: import('playwright').Page) =>
  page.evaluate(() => {
    const field = [...document.querySelectorAll('textarea[aria-label="Message"]')].find(node => node.getBoundingClientRect().width > 0)
    const card = document.querySelector('div[aria-label="Fixture details"]')
    return Boolean(field && card && field.getBoundingClientRect().right <= card.getBoundingClientRect().left)
  })

test('a large phone section mounts nearby rows once and updates only the selected pair', async () => {
  const { page } = await openAt(context, origin, phones[0]!)
  const counter = await page.evaluateHandle(() => {
    const shell = window.sand.get<Shell>({ id: 'shell' })!
    const kit = window.sand.get<Kit>({ id: 'kit' })!
    const workRow = kit.workRow
    let renders = 0
    kit.workRow = (...args) => {
      renders++
      return workRow(...args)
    }
    const rows = Array.from({ length: 200 }, (_, i): ShellRow => ({
      id: String(i), label: 'Project ' + i, to: { kind: 'fixture', id: String(i) },
    }))
    shell.section({ id: 'projects', order: -1, groups: () => [{ id: 'projects', label: 'Projects', fold: 'open', rows }] })
    return { reset: () => (renders = 0), count: () => renders }
  })
  await tap(page, 'Show the sidebar')
  const list = page.locator('nav[aria-label="Sidebar"]')
  const mounted = list.locator('.ui-rail-row').filter({ hasText: /^Project / })
  await mounted.first().waitFor()
  const count = await mounted.count()
  expect(count).toBeGreaterThan(5)
  expect(count).toBeLessThan(24)
  expect(await counter.evaluate(value => value.count())).toBe(count)
  await tap(page, 'Project 0')
  expect(await screen(page, 'fixture/0')).toBe('fixture/0')
  await tap(page, 'Show the sidebar')
  await list.locator('[aria-current="page"]').getByText('Project 0').waitFor()
  await counter.evaluate(value => value.reset())
  await tap(page, 'Project 1')
  expect(await screen(page, 'fixture/1')).toBe('fixture/1')
  await list.locator('[aria-current="page"]').getByText('Project 1').waitFor()
  expect(await counter.evaluate(value => value.count())).toBe(2)
  await tap(page, 'Show the sidebar')
  const heading = list.getByRole('button', { name: /^Projects/ })
  await heading.click()
  expect(await list.getByText('Project 1', { exact: true }).count()).toBe(0)
  await heading.click()
  await list.getByRole('button', { name: 'Project 198', exact: true }).focus()
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Project 199')
  await mounted.filter({ hasText: 'Project 199' }).waitFor()
  await mounted.filter({ hasText: 'Project 0' }).waitFor({ state: 'detached' })
  expect(await mounted.count()).toBeLessThan(24)
  await page.keyboard.press('Enter')
  expect(await screen(page, 'fixture/199')).toBe('fixture/199')
  await page.close()
})

test('a filtered section reflects title and activity changes while open', async () => {
  const { page } = await openAt(context, origin, phones[0]!)
  await page.evaluate(() => {
    const shell = window.sand.get<Shell>({ id: 'shell' })!
    const row = { id: 'inbox', label: 'Inbox', to: { kind: 'fixture', id: 'inbox' } }
    shell.section({
      id: 'updates', order: -1,
      groups: () => {
        const filtered = shell.current().id === 'inbox'
        const rows: ShellRow[] = filtered
          ? [{ ...row, label: 'Unread items', status: 'running' }]
          : [row, { id: 'sent', label: 'Sent items', to: { kind: 'fixture', id: 'sent' } }]
        return [{ id: 'mail', label: 'Mail', rows }]
      },
    })
  })
  await tap(page, 'Show the sidebar')
  await page.getByText('Sent items').waitFor()
  await tap(page, 'Inbox')
  await tap(page, 'Show the sidebar')
  const active = page.locator('nav .ui-rail-row[aria-current="page"]')
  await active.getByText('Unread items').waitFor()
  expect(await active.locator('[title="Running"]').count()).toBe(1)
  expect(await page.getByText('Sent items').count()).toBe(0)
  await page.close()
})

test('scrolling and stopping the phone sidebar never select a row or open its menu', async () => {
  const phone = await openAt(context, origin, phones[1]!)
  const { page } = phone
  const hand = finger(phone)
  await page.evaluate(() => {
    const shell = window.sand.get<Shell>({ id: 'shell' })!
    const rows = Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      label: `Bot ${i}`,
      to: { kind: 'fixture', id: 'plain' },
      menu: () => [{ id: 'details', label: 'Details', run: () => shell.open({ kind: 'fixture', id: 'chat' }) }],
    }))
    shell.section({ id: 'bots', groups: () => [{ id: 'bots', label: 'Bots', rows }] })
  })
  await tap(page, 'Show the sidebar')
  const list = page.locator('nav[aria-label="Sidebar"] .overflow-y-auto')
  const menu = page.locator('[data-menu-layer]')
  await list.getByText('Bot 0', { exact: true }).tap({ trial: true })
  await drag(phone, [180, 470], [125, 180], { holdMs: 120 })
  expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  const untouched = async () => {
    expect(await menu.count()).toBe(0)
    expect(await screen(page)).toBe('fixture-start')
    expect(await drawer(page)).toBe(true)
  }
  await untouched()
  await drag(phone, [180, 470], [180, 250], flick)
  await page.touchscreen.tap(160, 310)
  await untouched()
  const row = list.getByText('Bot 12', { exact: true })
  await row.evaluate(node => node.scrollIntoView({ block: 'center' }))
  const y = await row.evaluate(node => node.getBoundingClientRect().y + 8)
  const scroll = () => list.evaluate(node => new Promise<void>(resolve => {
    node.addEventListener('scroll', () => resolve(), { once: true })
    node.scrollBy(0, -4)
  }))
  await Bun.sleep(300)
  await hand.down(160, y)
  await scroll()
  await Bun.sleep(600)
  await untouched()
  await hand.up()
  await untouched()
  await list.dispatchEvent('scroll')
  await page.touchscreen.tap(160, y)
  await untouched()
  await hand.down(160, y)
  await scroll()
  await row.dispatchEvent('contextmenu', { pointerType: 'touch' })
  await Bun.sleep(600)
  await untouched()
  await hand.up()
  await untouched()
  await Bun.sleep(300)
  await hand.down(160, y)
  await menu.getByText('Details').waitFor({ timeout: 2000 })
  await hand.up()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await page.touchscreen.tap(160, y)
  expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
  await page.close()
})

test('only the touch that stops a scrolling list loses its click', async () => {
  const { page } = await openAt(context, origin, phones[0]!)
  const clicks = await page.evaluate(() => {
    const list = document.body.appendChild(document.createElement('div'))
    const row = list.appendChild(document.createElement('button'))
    const accepted: number[] = []
    row.onclick = event => accepted.push(event.pointerId)
    const send = (type: string, pointerId: number) => row.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId, pointerType: 'touch', isPrimary: true, detail: 1,
    }))
    const tap = (id: number) => {
      send('pointerdown', id)
      send('pointerup', id)
      send('click', id)
    }
    list.dispatchEvent(new Event('scroll'))
    tap(1)
    list.dispatchEvent(new Event('scrollend'))
    tap(2)
    send('pointerdown', 3)
    list.dispatchEvent(new Event('scroll'))
    send('pointercancel', 3)
    list.dispatchEvent(new Event('scroll'))
    list.dispatchEvent(new Event('scrollend'))
    tap(4)
    return accepted
  })
  expect(clicks).toEqual([2, 4])
  await page.close()
})

describe('at 736 wide', () => {
  let phone: Phone
  const mid = tablet.height / 2

  beforeAll(async () => {
    phone = await openAt(context, `${origin}/?view=fixture&id=plain`, tablet)
  }, 30_000)
  afterAll(() => phone.page.close())

  test('the card floats over the screen and keeps the sidebar', async () => {
    const { page } = phone
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })?.showAside('fixture-aside', true))
    expect(await until(() => asideShown(page), shown => shown === true)).toBe(true)
    expect(await state(page)).toBe('wide')
    expect(await drawer(page, true)).toBe(true)
    expect(await roomFor(page)).toBe(false)
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })?.showAside('fixture-aside', false))
    expect(await until(() => asideShown(page), shown => shown === false)).toBe(false)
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
  test('the header button shows and hides the card, a roomy screen makes room for it, and the choice survives a reload', async () => {
    const { page } = await openAt(context, `${origin}/?view=fixture&id=plain`, { width: 1280, height: 800 })
    if (await asideShown(page)) await tap(page, 'Fixture details')
    expect(await until(() => asideShown(page), shown => shown === false)).toBe(false)
    await tap(page, 'Fixture details')
    expect(await until(() => asideShown(page), shown => shown === true)).toBe(true)
    expect(await roomFor(page)).toBe(true)
    await page.reload()
    await page.getByText('Fixture plain').waitFor()
    expect(await until(() => asideShown(page), shown => shown === true)).toBe(true)
    await tap(page, 'Fixture details')
    expect(await until(() => asideShown(page), shown => shown === false)).toBe(false)
    await page.goto(origin)
    expect(await page.getByRole('button', { name: 'Fixture details' }).count()).toBe(0)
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
