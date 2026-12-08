import { afterAll, beforeAll, expect, test } from 'bun:test'
import { listen } from '@vaakx-dev/vrui'
import { chromium, type Browser, type BrowserContext, type Page, type Route, type WebSocketRoute } from 'playwright'
import { startSandbox } from './sandbox'

const APP_ORIGIN = 'https://sand.localhost'
const LAN_ORIGIN = 'https://pc.test'

let sand: Awaited<ReturnType<typeof startSandbox>>
let pc: URL
let browser: Browser
let app: BrowserContext

beforeAll(async () => {
  sand = await startSandbox([])
  pc = new URL(sand.url)
  browser = await chromium.launch()
  app = await pairedApp()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

const onPc = (url: string) => {
  const { pathname, search } = new URL(url)
  return `${pc.origin}${pathname}${search}`
}

const proxyToPc = async (route: Route) => {
  await route.fulfill({ response: await route.fetch({ url: onPc(route.request().url()) }) })
}

const refuseImages = async (route: Route) => (route.request().resourceType() === 'image' ? route.abort() : proxyToPc(route))

const pipeToPc = (page: WebSocketRoute) => {
  const socket = new WebSocket(onPc(page.url()).replace(/^http/, 'ws'))
  socket.binaryType = 'arraybuffer'
  const opened = new Promise(resolve => listen(socket, 'open', resolve))
  const stops = [
    listen<MessageEvent>(socket, 'message', ({ data }) => page.send(typeof data === 'string' ? data : Buffer.from(data))),
    listen<CloseEvent>(socket, 'close', ({ code, reason }) => page.close({ code, reason })),
  ]
  page.onMessage(message => void opened.then(() => socket.send(typeof message === 'string' ? message : new Uint8Array(message))))
  page.onClose(() => {
    stops.forEach(stop => stop())
    socket.close()
  })
}

interface SharedFromApp {
  kind: 'share'
  text: string
  files: { url: string; name: string; type: string }[]
}

const androidApp = async (shared?: SharedFromApp): Promise<BrowserContext> => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await context.addInitScript(
    ({ routes, shared }) => {
      let waiting = shared
      const posted: string[] = []
      const app: EventTarget & { postMessage(message: string): void; posted: string[] } = Object.assign(new EventTarget(), {
        posted,
        postMessage(message: string) {
          posted.push(message)
          if (!waiting || JSON.parse(message).kind !== 'take-share') return
          const reply = new MessageEvent('message', { data: JSON.stringify(waiting) })
          waiting = undefined
          app.dispatchEvent(reply)
        },
      })
      Object.assign(window, { sandApp: app, sandAppStart: { routes, push: false, versionCode: 1 } })
    },
    { routes: [LAN_ORIGIN], shared },
  )
  await context.route(`${APP_ORIGIN}/**`, proxyToPc)
  await context.route(`${LAN_ORIGIN}/**`, refuseImages)
  await context.routeWebSocket(`${LAN_ORIGIN.replace(/^https/, 'wss')}/**`, pipeToPc)
  return context
}

const pairedApp = async () => {
  const context = await androidApp()
  const page = await context.newPage()
  await page.goto(`${APP_ORIGIN}/${pc.hash}`)
  await page.waitForFunction(() => !location.hash.includes('pair='))
  await page.close()
  return context
}

const pictureOutcome = async (page: Page, name: string) => {
  const outcome = await page.waitForFunction(alt => {
    const shown = [...document.images].some(image => image.alt === alt && image.complete && image.naturalWidth > 0)
    if (shown) return 'shown'
    return document.body.innerText.includes('Image unavailable') && 'unavailable'
  }, name)
  return outcome.jsonValue()
}

test('in the Android app, Back closes the open menu first and only then lets the app leave the page', async () => {
  const page = await app.newPage()
  await page.goto(`${APP_ORIGIN}/`)
  await page.getByRole('textbox').first().waitFor()
  await page.locator('[aria-haspopup=menu]').first().click()
  const menu = page.getByRole('menu')
  await menu.waitFor()
  expect(await page.evaluate(() => window.sandAppBack?.())).toBe(true)
  await menu.waitFor({ state: 'detached' })
  expect(await page.evaluate(() => window.sandAppBack?.())).toBe(false)
  await page.close()
}, 60_000)

test('in the Android app, theme changes sync theme-color meta, root background, and native system bars', async () => {
  const page = await app.newPage()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`${APP_ORIGIN}/`)
  await page.getByRole('textbox').first().waitFor()

  const readState = () =>
    page.evaluate(() => ({
      metas: [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(meta => meta.content),
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      lastTheme: [
        ...((window as unknown as { sandApp?: { posted?: string[] } }).sandApp?.posted ?? []),
      ]
        .map(raw => JSON.parse(raw) as { kind?: string; background?: string; mode?: string })
        .filter(msg => msg.kind === 'theme')
        .at(-1),
    }))

  const darkState = await readState()
  expect(darkState.metas).toEqual(['#1a1a1a', '#1a1a1a'])
  expect(darkState.htmlBg).toBe('rgb(26, 26, 26)')
  expect(darkState.bodyBg).toBe('rgb(26, 26, 26)')
  expect(darkState.lastTheme).toEqual({ kind: 'theme', background: '#1a1a1a', mode: 'dark' })

  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForFunction(() => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content === '#f7f7f7')

  const lightState = await readState()
  expect(lightState.metas).toEqual(['#f7f7f7', '#f7f7f7'])
  expect(lightState.htmlBg).toBe('rgb(247, 247, 247)')
  expect(lightState.bodyBg).toBe('rgb(247, 247, 247)')
  expect(lightState.lastTheme).toEqual({ kind: 'theme', background: '#f7f7f7', mode: 'light' })
  await page.close()
}, 60_000)

test('opening the page from a notification\'s Reply puts the cursor in the composer and drops the flag from the address', async () => {
  const page = await app.newPage()
  await page.goto(`${APP_ORIGIN}/?reply`)
  await page.getByRole('textbox').first().waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'textbox')
  expect(new URL(page.url()).searchParams.has('reply')).toBe(false)
  await page.close()
}, 60_000)

test('in the Android app, a chat picture loads through the page the app serves, since the WebView loads no pictures straight from the PC', async () => {
  const page = await app.newPage()
  await page.goto(`${APP_ORIGIN}/`)
  const box = page.getByRole('textbox').first()
  await box.waitFor()
  await page.locator('input[type=file]').first().setInputFiles({ name: 'tide.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await box.fill('look at this')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.waitForURL(/view=thread/)
  await page.reload()
  expect(await pictureOutcome(page, 'tide.png')).toBe('shown')
  await page.close()
}, 60_000)

test('in the Android app, a picture shared from another app goes to a new thread with a note in one tap', async () => {
  const picture = { url: '/~app/shared/first', name: 'reef.png', type: 'image/png' }
  const context = await androidApp({ kind: 'share', text: '', files: [picture] })
  const blank = await context.newPage()
  const shot = await blank.screenshot()
  await blank.close()
  await context.route(`${APP_ORIGIN}${picture.url}`, route => route.fulfill({ contentType: picture.type, body: shot }))
  const page = await context.newPage()
  await page.goto(`${APP_ORIGIN}/${new URL(await sand.pairedUrl()).hash}`)
  const sheet = page.getByLabel('Send to sand', { exact: true })
  await sheet.getByText('reef.png').waitFor()
  await sheet.getByLabel('Add a message').fill('what lives here?')
  await sheet.getByRole('button', { name: /New thread/ }).click()
  await page.waitForURL(/view=thread/)
  await page.reload()
  expect(await pictureOutcome(page, 'reef.png')).toBe('shown')
  await page.getByText('what lives here?').first().waitFor()
  await context.close()
}, 60_000)
