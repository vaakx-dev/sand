import type { Settings } from '@sand/settings/contract'
import type { Shell } from '@sand/ui-shell/contract'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Browser, BrowserContext, Page } from 'playwright'
import { startSandbox } from './sand'
import { cover, drag, drawer, finger, openAt, phones, screen, state, swipe, tap, touchBrowser, until, watchShade, type Phone } from './touch'

const flick = { steps: 4, gapMs: 0 }

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser
let context: BrowserContext
let origin: string

beforeAll(async () => {
  sand = await startSandbox()
  ;({ browser, context } = await touchBrowser())
  const { page } = await openAt(context, sand.url, phones[0]!)
  await page.close()
  origin = new URL(sand.url).origin
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

const chatScroll = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('div.overflow-y-auto')].find(node => node.textContent?.includes('Line 39'))?.scrollTop ?? -1)

const scrollChat = (page: Page, to: 'end' | number) =>
  page.evaluate(top => {
    const list = [...document.querySelectorAll('div.overflow-y-auto')].find(node => node.textContent?.includes('Line 39'))
    list?.scrollTo({ top: top === 'end' ? list.scrollHeight : top })
  }, to)

const mainEdge = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('[data-part="main"]')].find(node => node.checkVisibility({ visibilityProperty: true }))!.getBoundingClientRect().left)

const screensAt = (page: Page, x: number) =>
  page.evaluate(x => {
    const covers = (frame: HTMLElement) => frame.getBoundingClientRect().left <= x && x < frame.getBoundingClientRect().right
    const frames = [...document.querySelectorAll<HTMLElement>('[data-screen]')]
    return frames.filter(frame => frame.checkVisibility({ visibilityProperty: true }) && covers(frame)).map(frame => frame.dataset.screen)
  }, x)

const sidebarEdge = (page: Page) => page.evaluate(() => document.querySelector('nav[aria-label="Sidebar"]')!.getBoundingClientRect().right)

test('sparse swipes keep their origin and yield to scrolling only before committing', async () => {
  const size = phones[0]!
  const phone = await openAt(context, `${origin}/?view=fixture&id=plain`, size)
  const { page } = phone
  const hand = finger(phone)
  const scroll = () => page.evaluate(() => {
    const list = [...document.querySelectorAll('div.overflow-y-auto')].find(node => node.textContent?.includes('Line 39'))!
    return new Promise<void>(resolve => {
      list.addEventListener('scroll', () => resolve(), { once: true })
      list.scrollBy(0, 40)
    })
  })
  const settled = (edge: number) => until(async () => Math.round(await sidebarEdge(page)), value => value === edge)
  await swipe(phone, [24, 400], [340, 400], { steps: 1 })
  expect(await sidebarEdge(page)).toBe(0)
  await hand.down(100, 400)
  await scroll()
  await hand.move(340, 400)
  await hand.up()
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  expect(await sidebarEdge(page)).toBe(0)
  await hand.down(100, 400)
  await hand.move(340, 400)
  expect(await settled(240)).toBe(240)
  await phone.cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  expect(await settled(0)).toBe(0)
  await hand.down(100, 400)
  await hand.move(130, 422)
  await hand.move(340, 422)
  expect(await settled(240)).toBe(240)
  await scroll()
  await hand.up()
  expect(await settled(size.width)).toBe(size.width)
  await swipe(phone, [340, 400], [100, 400], { steps: 1 })
  expect(await sidebarEdge(page)).toBe(0)
  await swipe(phone, [100, 400], [340, 400], { steps: 1 })
  expect(await sidebarEdge(page)).toBe(size.width)
  await tap(page, 'Hide the sidebar')
  expect(await settled(0)).toBe(0)
  await page.evaluate(() => {
    const target = document.elementFromPoint(100, 400)!
    const touch = (clientX: number) => new Touch({ target, identifier: 1, clientX, clientY: 400 })
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(100)] }))
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [touch(340)] }))
  })
  expect(await settled(size.width)).toBe(size.width)
  await page.close()
})

test('sheet and card handles follow the captured pointer, reset on interruption and dismiss at release', async () => {
  const { page } = await openAt(context, `${origin}/?view=fixture&id=plain`, phones[0]!)
  for (const surface of ['sheet', 'card']) {
    if (surface === 'sheet') {
      await tap(page, 'Show the sidebar')
      await tap(page, 'Open sheet')
    } else {
      await tap(page, 'Fixture details')
    }
    const handle = page.locator('div[style*="cursor: grab"]').filter({ visible: true })
    await handle.waitFor()
    const y = (await handle.boundingBox())!.y + 6
    const offset = () => handle.evaluate(node => new DOMMatrix(getComputedStyle(node.parentElement!).transform).m42)
    for (const event of ['pointercancel', 'lostpointercapture', 'pointerup']) {
      await page.mouse.move(180, y)
      await page.mouse.down()
      await page.mouse.move(180, y + 20)
      expect(await until(offset, value => value === 20)).toBe(20)
      await handle.dispatchEvent(event, { pointerId: 1, clientY: y + 110 })
      await page.mouse.up()
      if (event !== 'pointerup') expect(await offset()).toBe(0)
    }
    await handle.waitFor({ state: 'hidden' })
  }
  await page.close()
})

describe.each(phones)('on a $name', size => {
  let phone: Phone
  const mid = () => size.height / 2

  beforeAll(async () => {
    phone = await openAt(context, `${origin}/?keep=1`, size)
  }, 30_000)
  afterAll(() => phone.page.close())

  const pick = async (label: string, route: string) => {
    const { page } = phone
    expect(await drawer(page, false)).toBe(false)
    await tap(page, 'Show the sidebar')
    expect(await drawer(page, true)).toBe(true)
    await page.getByRole('button', { name: new RegExp(label) }).filter({ visible: true }).last().click()
    expect(await screen(page, route)).toBe(route)
    expect(await drawer(page, false)).toBe(false)
  }

  const openPlain = () => pick('Plain screen', 'fixture/plain')

  test('opening sand lands on the landing screen, and a sidebar row replaces the chat in the address with no back arrow', async () => {
    const { page } = phone
    expect(await state(page)).toBe('phone')
    expect(await screen(page, 'fixture-start')).toBe('fixture-start')
    await openPlain()
    const address = new URL(page.url()).searchParams
    expect([address.get('view'), address.get('id'), address.get('keep')]).toEqual(['fixture', 'plain', '1'])
    expect(await page.getByRole('button', { name: 'Back', exact: true }).count()).toBe(0)
    await pick('Split screen', 'fixture/split')
    await page.goBack()
    expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
    await page.goForward()
    expect(await screen(page, 'fixture/split')).toBe('fixture/split')
  })

  test('a route opened in place of an entry someone else pushed still goes back', async () => {
    const { page } = phone
    await openPlain()
    const before = page.url()
    await page.evaluate(() => {
      history.pushState({}, '', `${location.pathname}${location.search}&session=pushed`)
      window.sand.get<Shell>({ id: 'shell' })?.open({ kind: 'fixture', id: 'split' }, { replace: true })
    })
    expect(await screen(page, 'fixture/split')).toBe('fixture/split')
    expect(new URL(page.url()).searchParams.get('session')).toBe('pushed')
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })?.back())
    expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
    expect(page.url()).toBe(before)
  })

  test('a swipe right slides the full-width sidebar over the chat, and a swipe left puts it away with the scroll kept', async () => {
    const { page } = phone
    await openPlain()
    await scrollChat(page, 300)
    const scrolled = await chatScroll(page)
    await swipe(phone, [60, mid()], [100, mid()])
    expect(await drawer(page, false)).toBe(false)
    await swipe(phone, [60, mid()], [size.width - 30, mid()])
    expect(await drawer(page, true)).toBe(true)
    const look = await page.evaluate(() => {
      const sidebar = document.querySelector('nav[aria-label="Sidebar"]')!
      const list = sidebar.querySelector('.overflow-y-auto')!
      return { width: sidebar.getBoundingClientRect().width, edge: getComputedStyle(sidebar).boxShadow, scrollbar: getComputedStyle(list).scrollbarWidth }
    })
    expect(look).toEqual({ width: size.width, edge: 'none', scrollbar: 'none' })
    await swipe(phone, [size.width - 30, mid()], [20, mid()], flick)
    expect(await drawer(page, false)).toBe(false)
    expect(await screen(page)).toBe('fixture/plain')
    expect(await chatScroll(page)).toBe(scrolled)
    await swipe(phone, [60, mid()], [size.width - 30, mid()], flick)
    expect(await drawer(page, true)).toBe(true)
    await tap(page, 'Hide the sidebar')
    expect(await drawer(page, false)).toBe(false)
    await swipe(phone, [60, mid()], [size.width - 30, mid()], flick)
    expect(await drawer(page, true)).toBe(true)
    await page.goBack()
    expect(await drawer(page, false)).toBe(false)
    expect(await screen(page)).toBe('fixture/plain')
  })

  test('a sidebar caught mid-slide stays under the finger, quick reversals end where the last swipe pointed, and the shade never flashes', async () => {
    const { page } = phone
    const y = mid()
    await openPlain()
    await drag(phone, [40, y], [40 + size.width * 0.6, y], { holdMs: 120 })
    const hand = finger(phone)
    await hand.down(size.width / 2, y)
    await hand.move(size.width / 2 - 24, y)
    await Bun.sleep(50)
    const caught = await sidebarEdge(page)
    await Bun.sleep(200)
    expect(await sidebarEdge(page)).toBe(caught)
    expect(caught).toBeLessThan(size.width - 20)
    await hand.up()
    expect(await until(() => sidebarEdge(page), edge => edge === size.width)).toBe(size.width)

    const shade = watchShade(page)
    await drag(phone, [size.width - 30, y], [20, y], flick)
    await drag(phone, [40, y], [size.width - 30, y], flick)
    await drag(phone, [size.width - 30, y], [20, y], flick)
    expect(await until(() => sidebarEdge(page), edge => edge === 0)).toBe(0)
    const samples = await shade()
    expect(samples.length).toBeGreaterThan(10)
    expect(samples.filter(([drawn, shade]) => drawn > 0.01 && Math.abs(drawn - shade) > 0.05)).toEqual([])
    expect(samples.at(-1)).toEqual([0, 0])
  })

  test('a swipe left covers the chat with the side panel, and a swipe right steps back to the same chat', async () => {
    const { page } = phone
    await openPlain()
    await scrollChat(page, 300)
    const scrolled = await chatScroll(page)
    await swipe(phone, [size.width - 60, mid()], [size.width - 110, mid()])
    expect(await cover(page, 'Fixture panel', false)).toBe(false)
    await swipe(phone, [size.width - 60, mid()], [30, mid()])
    expect(await cover(page, 'Fixture panel', true)).toBe(true)
    expect(await screen(page)).toBe('fixture/plain')
    await swipe(phone, [60, mid()], [size.width - 30, mid()])
    expect(await cover(page, 'Fixture panel', false)).toBe(false)
    expect(await drawer(page)).toBe(false)
    expect(await chatScroll(page)).toBe(scrolled)
  })

  test('Details opens as a non-competing card and Close returns to the chat', async () => {
    const { page } = phone
    await openPlain()
    await tap(page, 'Fixture panel')
    expect(await cover(page, 'Fixture panel', true)).toBe(true)
    await tap(page, 'Close Fixture panel')
    expect(await cover(page, 'Fixture panel', false)).toBe(false)
    await tap(page, 'Fixture details')
    const card = page.locator('div[aria-label="Fixture details"]')
    await card.waitFor()
    expect(await page.getByText('Details content').filter({ visible: true }).isVisible()).toBe(true)
    await tap(page, 'Close Fixture details')
    expect(await until(() => card.count(), count => count === 0)).toBe(0)
    expect(await screen(page)).toBe('fixture/plain')
  })

  test('vertical swipes never open the terminal; its button does, and a swipe down puts it away', async () => {
    const { page } = phone
    await openPlain()
    await scrollChat(page, 'end')
    await swipe(phone, [size.width / 2, mid()], [size.width / 2, 60])
    await swipe(phone, [size.width / 2, size.height - 4], [size.width / 2, 60])
    expect(await cover(page, 'Fixture terminal')).toBe(false)
    await tap(page, 'Fixture terminal')
    expect(await cover(page, 'Fixture terminal', true)).toBe(true)
    await swipe(phone, [size.width / 2, 120], [size.width / 2, size.height - 60])
    expect(await cover(page, 'Fixture terminal', false)).toBe(false)
    expect(await screen(page)).toBe('fixture/plain')
  })

  test('a swipe from the right edge belongs to the phone', async () => {
    const { page } = phone
    await openPlain()
    await scrollChat(page, 'end')
    await swipe(phone, [size.width - 4, mid()], [30, mid()])
    expect(await cover(page, 'Fixture panel')).toBe(false)
  })

  test('a sideways swipe over a wide table scrolls the table first', async () => {
    const { page } = phone
    await openPlain()
    await scrollChat(page, 0)
    const table = page.locator('table').filter({ visible: true }).first()
    const box = (await table.boundingBox())!
    const y = box.y + box.height / 2
    const scrolled = () => table.evaluate(node => node.parentElement!.scrollLeft)
    await swipe(phone, [size.width - 60, y], [60, y])
    expect(await scrolled()).toBeGreaterThan(0)
    expect(await cover(page, 'Fixture panel')).toBe(false)
    const before = await scrolled()
    await swipe(phone, [60, y], [size.width - 60, y])
    expect(await scrolled()).toBeLessThan(before)
    expect(await drawer(page)).toBe(false)
  })

  test('a swipe started while editing text never fires', async () => {
    const { page } = phone
    await openPlain()
    const field = page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
    await field.click()
    const box = (await field.boundingBox())!
    await swipe(phone, [box.x + 10, box.y + box.height / 2], [size.width - 30, box.y + box.height / 2])
    expect(await drawer(page)).toBe(false)
    await swipe(phone, [box.x + box.width - 10, box.y + box.height / 2], [30, box.y + box.height / 2])
    expect(await cover(page, 'Fixture panel')).toBe(false)
  })

  test('selected text holds only the swipes that start on it', async () => {
    const { page } = phone
    await openPlain()
    await scrollChat(page, 0)
    const line = page.getByText('Line 2 of a long screen.').filter({ visible: true })
    await line.evaluate(node => getSelection()?.selectAllChildren(node))
    const box = (await line.boundingBox())!
    const y = box.y + box.height / 2
    const selected = () => page.evaluate(() => getSelection()?.toString())
    await swipe(phone, [60, mid()], [size.width - 60, mid()])
    expect(await drawer(page, true)).toBe(true)
    await swipe(phone, [size.width - 40, mid()], [40, mid()], flick)
    expect(await drawer(page, false)).toBe(false)
    expect(await selected()).toBe('Line 2 of a long screen.')
    await swipe(phone, [box.x + 40, y], [size.width - 30, y])
    expect(await drawer(page)).toBe(false)
    await page.evaluate(() => getSelection()?.removeAllRanges())
  })

  test('the header button covers the chat with the side panel, and back or Close shows the same chat', async () => {
    const { page } = phone
    await openPlain()
    await tap(page, 'Fixture panel')
    expect(await cover(page, 'Fixture panel', true)).toBe(true)
    expect(await page.getByText('Panel content').filter({ visible: true }).isVisible()).toBe(true)
    await page.goBack()
    expect(await cover(page, 'Fixture panel', false)).toBe(false)
    expect(await screen(page)).toBe('fixture/plain')
    await tap(page, 'Fixture panel')
    expect(await cover(page, 'Fixture panel', true)).toBe(true)
    await tap(page, 'Close Fixture panel')
    expect(await cover(page, 'Fixture panel', false)).toBe(false)
    expect(await screen(page)).toBe('fixture/plain')
  })

  test('Settings opens as the window, a page goes deeper, and Back or browser back walks out', async () => {
    const { page } = phone
    const plugins = () => page.getByRole('button', { name: 'Plugins', exact: true }).filter({ visible: true }).click()
    await openPlain()
    await tap(page, 'Show the sidebar')
    await tap(page, 'Settings')
    expect(await screen(page, 'settings')).toBe('settings')
    await plugins()
    expect(await screen(page, 'settings/plugins')).toBe('settings/plugins')
    await tap(page, 'Back')
    expect(await screen(page, 'settings')).toBe('settings')
    await tap(page, 'Back')
    expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
    await tap(page, 'Show the sidebar')
    await tap(page, 'Settings')
    await plugins()
    expect(await screen(page, 'settings/plugins')).toBe('settings/plugins')
    await page.goBack()
    expect(await screen(page, 'settings')).toBe('settings')
    await page.goBack()
    expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
  })

  test('a swipe right in Settings steps back to the Settings list, then out, never opens the sidebar, and can be caught on the way out', async () => {
    const { page } = phone
    await openPlain()
    await tap(page, 'Show the sidebar')
    await tap(page, 'Settings')
    await page.getByRole('button', { name: 'Plugins', exact: true }).filter({ visible: true }).click()
    expect(await screen(page, 'settings/plugins')).toBe('settings/plugins')
    await drag(phone, [60, mid()], [size.width - 60, mid()], flick)
    const hand = finger(phone)
    await hand.down(size.width / 2, mid())
    await hand.move(size.width / 2 - 24, mid())
    await hand.move(20, mid())
    await hand.up()
    expect(await until(() => mainEdge(page), edge => edge === 0)).toBe(0)
    expect(await screen(page)).toBe('settings/plugins')
    await swipe(phone, [60, mid()], [size.width - 30, mid()])
    expect(await screen(page, 'settings')).toBe('settings')
    expect(await drawer(page)).toBe(false)
    await swipe(phone, [60, mid()], [size.width - 30, mid()])
    expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
    expect(await drawer(page)).toBe(false)
  })

  test('a swipe back in Settings shows the screen it goes back to under the finger, from the first move', async () => {
    const { page } = phone
    const y = mid()
    const swipeBack = async (from: string, to: string) => {
      expect(await screensAt(page, 20)).toEqual([from])
      const hand = finger(phone)
      await hand.down(60, y)
      await hand.move(90, y)
      await hand.move(100, y)
      await hand.move(size.width - 60, y)
      await Bun.sleep(50)
      const shown = await screensAt(page, 20)
      await hand.up()
      expect(shown).toEqual([to])
      expect(await screen(page, to.replace(/\/$/, ''))).toBe(to.replace(/\/$/, ''))
      expect(await screensAt(page, 20)).toEqual([to])
    }
    await openPlain()
    await tap(page, 'Show the sidebar')
    await tap(page, 'Settings')
    expect(await screen(page, 'settings')).toBe('settings')
    await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })?.open('fixture-child'))
    expect(await screen(page, 'settings/fixture-child')).toBe('settings/fixture-child')
    await swipeBack('settings/fixture-child', 'settings/fixture-parent')
    await swipeBack('settings/fixture-parent', 'settings/')
    await swipeBack('settings/', 'fixture/plain')
  })

  test('browser back closes a sheet and keeps the window', async () => {
    const { page } = phone
    await openPlain()
    await tap(page, 'Show the sidebar')
    const before = page.url()
    await tap(page, 'Open sheet')
    const sheet = page.getByRole('dialog', { name: 'Fixture sheet' })
    await sheet.waitFor()
    await page.goBack()
    expect(await until(() => sheet.count(), count => count === 0)).toBe(0)
    expect(await screen(page)).toBe('fixture/plain')
    expect(new URL(page.url()).searchParams.get('id')).toBe(new URL(before).searchParams.get('id'))
  })
})

test('mobile sidebar and covers sync system bars across dark and light modes and fill safe areas edge to edge', async () => {
  const fresh = await touchBrowser()
  try {
    const page = await fresh.context.newPage()
    await page.addInitScript(() => {
      const messages: { kind: string; background: string; mode: string }[] = []
      Object.assign(window, {
        sandAppMessages: messages,
        sandApp: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) },
      })
    })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize(phones[0]!)
    await page.goto(sand.url)
    await page.getByRole('button', { name: 'Show the sidebar' }).first().waitFor()

    const barState = () =>
      page.evaluate(() => {
        const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(meta => meta.content)
        const messages = (window as unknown as { sandAppMessages: { kind: string; background: string; mode: string }[] }).sandAppMessages
        return {
          metas,
          html: document.documentElement.style.backgroundColor,
          body: document.body.style.backgroundColor,
          last: messages.at(-1),
        }
      })

    const initial = await barState()
    expect(initial.metas.every(value => value === '#1a1a1a')).toBe(true)
    expect(initial.last).toEqual({ kind: 'theme', background: '#1a1a1a', mode: 'dark' })

    const safeLayout = await page.evaluate(() => {
      const app = document.querySelector('[data-part="app"]')!
      const sidebar = document.querySelector('nav[aria-label="Sidebar"]')!
      return {
        appHasSafe: app.matches('.pt-safe, .pb-safe'),
        sidebarHasSafe: sidebar.matches('.pt-safe.pb-safe'),
      }
    })
    expect(safeLayout).toEqual({ appHasSafe: false, sidebarHasSafe: true })

    await tap(page, 'Show the sidebar')
    expect(await drawer(page, true)).toBe(true)
    expect(await until(async () => (await barState()).last?.background, color => color === '#141414')).toBe('#141414')
    const darkOpen = await barState()
    expect(darkOpen.metas.every(value => value === '#141414')).toBe(true)
    expect(darkOpen.html).toBe('rgb(20, 20, 20)')
    expect(darkOpen.body).toBe('rgb(20, 20, 20)')

    await page.emulateMedia({ colorScheme: 'light' })
    expect(await until(async () => (await barState()).last?.background, color => color === '#eeeeee')).toBe('#eeeeee')
    const lightOpen = await barState()
    expect(lightOpen.last).toEqual({ kind: 'theme', background: '#eeeeee', mode: 'light' })
    expect(lightOpen.metas.every(value => value === '#eeeeee')).toBe(true)

    await tap(page, 'Hide the sidebar')
    expect(await drawer(page, false)).toBe(false)
    expect(await until(async () => (await barState()).last?.background, color => color === '#f7f7f7')).toBe('#f7f7f7')
    const lightClosed = await barState()
    expect(lightClosed.last).toEqual({ kind: 'theme', background: '#f7f7f7', mode: 'light' })

    await page.emulateMedia({ colorScheme: 'dark' })
    expect(await until(async () => (await barState()).last?.background, color => color === '#1a1a1a')).toBe('#1a1a1a')

    await tap(page, 'Show the sidebar')
    await page.getByRole('button', { name: /Plain screen/ }).filter({ visible: true }).last().click()
    expect(await screen(page, 'fixture/plain')).toBe('fixture/plain')
    await tap(page, 'Fixture panel')
    expect(await cover(page, 'Fixture panel', true)).toBe(true)
    expect(await until(async () => (await barState()).last?.background, color => color === '#1f1f1f')).toBe('#1f1f1f')

    await tap(page, 'Close Fixture panel')
    expect(await cover(page, 'Fixture panel', false)).toBe(false)
    expect(await until(async () => (await barState()).last?.background, color => color === '#1a1a1a')).toBe('#1a1a1a')
  } finally {
    await fresh.browser.close()
  }
}, 30_000)

test('opening sand again lands in the last chat', async () => {
  const fresh = await touchBrowser()
  try {
    const { page } = await openAt(fresh.context, sand.url, phones[0]!)
    expect(await screen(page, 'fixture-start')).toBe('fixture-start')
    await tap(page, 'Show the sidebar')
    await page.getByRole('button', { name: /Chat screen/ }).filter({ visible: true }).last().click()
    expect(await screen(page, 'fixture/chat')).toBe('fixture/chat')
    await page.goto(origin)
    expect(await screen(page, 'fixture/chat')).toBe('fixture/chat')
  } finally {
    await fresh.browser.close()
  }
}, 30_000)

test('a cold-load swipe left opens the deferred side panel without opening the sidebar first', async () => {
  const fresh = await touchBrowser()
  try {
    const size = phones[0]!
    const mid = size.height / 2
    const chatUrl = new URL(sand.url)
    chatUrl.search = '?view=fixture&id=chat'
    const phone = await openAt(fresh.context, chatUrl.href, size)
    const { page } = phone
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text())
    })
    expect(await screen(page, 'fixture/chat')).toBe('fixture/chat')
    await swipe(phone, [size.width - 60, mid], [30, mid])
    expect(await cover(page, 'Side panel', true)).toBe(true)
    await swipe(phone, [60, mid], [size.width - 30, mid])
    expect(await cover(page, 'Side panel', false)).toBe(false)
    expect(await drawer(page)).toBe(false)
    expect(errors).toEqual([])
  } finally {
    await fresh.browser.close()
  }
}, 30_000)
