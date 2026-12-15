import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'
import { newChat, startSandbox, type Reply } from './sandbox'

const SEEDED = 6
const STILL_FRAMES = 20
const REPORT_HTML = `<!doctype html><html><body style="padding:16px">${Array.from(
  { length: 16 },
  (_, index) => `<p>Report row ${index + 1}: quarterly metrics and summary values.</p>`,
).join('')}<script>document.addEventListener('wheel', () => {}, { passive: false })</script></body></html>`

const paragraph = (n: number, at: number) => `Reply ${n} paragraph ${at + 1}: ${'lorem ipsum dolor sit amet '.repeat(8)}`
const paragraphs = (n: number) => Array.from({ length: 5 }, (_, at) => paragraph(n, at)).join('\n\n')

const replies: Reply[] = [
  ...Array.from({ length: SEEDED }, (_, at) => ({ text: paragraphs(at + 1) })),
  {
    text: '',
    call: { name: 'html', input: { action: 'render', title: 'Tall Report', html: REPORT_HTML } },
  },
  { text: 'Rendered the report above.' },
]

const sizes: { name: string; options: BrowserContextOptions; touch: boolean }[] = [
  { name: 'desktop', options: { viewport: { width: 1440, height: 900 } }, touch: false },
  { name: 'phone', options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, touch: true },
]

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser
let state: string
let thread: string

const scrollerExpr = `document.querySelector('[data-part="transcript"]:not([hidden])')`

const fromEnd = (page: Page) =>
  page.evaluate(`(() => {
    const el = ${scrollerExpr}
    return Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)
  })()`) as Promise<number>

const settledFromEnd = async (page: Page) => {
  await page.evaluate(`new Promise(done => {
    const el = ${scrollerExpr}
    let last = -1
    let still = 0
    const look = () => {
      const now = Math.round(el.scrollTop)
      still = now === last ? still + 1 : 0
      last = now
      if (still >= ${STILL_FRAMES}) return done()
      requestAnimationFrame(look)
    }
    look()
  })`)
  return fromEnd(page)
}

const touchDrag = async (page: Page, x: number, fromY: number, toY: number) => {
  const cdp = await page.context().newCDPSession(page)
  const steps = 12
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: fromY }] })
  for (let step = 1; step <= steps; step++) {
    const y = fromY + ((toY - fromY) * step) / steps
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
    await Bun.sleep(16)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

beforeAll(async () => {
  sand = await startSandbox(replies)
  browser = await chromium.launch()
  const context = await browser.newContext(sizes[0]!.options)
  const page = await context.newPage()
  await page.goto(sand.url)
  await newChat(page)
  await Bun.sleep(1000)
  state = JSON.stringify(await context.storageState())

  const send = async (text: string, waitFor: string) => {
    const box = page.getByRole('textbox').first()
    await box.fill(text)
    await box.press('Enter')
    await page.getByText(waitFor).waitFor({ state: 'attached', timeout: 20_000 })
  }

  for (let n = 1; n <= SEEDED; n++) await send(`message ${n}`, `Reply ${n} paragraph 5`)
  await page.waitForURL(/view=thread/)
  thread = page.url()
  await send('show report', 'Rendered the report above.')
  await page.locator('iframe[aria-label="Tall Report"]').waitFor({ state: 'visible', timeout: 20_000 })
  await context.close()
}, 180_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

for (const { name, options, touch } of sizes) {
  describe(`scrolling up over html_render on ${name}`, () => {
    test('stays scrolled up instead of snapping back to the bottom', async () => {
      const context = await browser.newContext({ ...options, storageState: JSON.parse(state) })
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      await page.goto(thread)
      const frame = page.locator('iframe[aria-label="Tall Report"]')
      await frame.waitFor({ state: 'visible' })
      const report = frame.contentFrame()
      await report.getByText('Report row 1:').waitFor({ state: 'visible' })
      expect(await settledFromEnd(page)).toBeLessThanOrEqual(2)

      const scrollerBox = await page.locator('[data-part="transcript"]:not([hidden])').boundingBox()
      const box = await frame.boundingBox()
      expect(box).not.toBeNull()
      expect(scrollerBox).not.toBeNull()
      const visibleTop = Math.max(box!.y, scrollerBox!.y)
      const visibleBottom = Math.min(box!.y + box!.height, options.viewport!.height - 180)
      const cx = Math.round(box!.x + box!.width / 2)
      const cy = Math.round((visibleTop + visibleBottom) / 2)

      const movement = await page.evaluateHandle(() => {
        const scroller = document.querySelector('[data-part="transcript"]:not([hidden])')!
        const events: string[] = []
        const record = (name: string) => events.push(`${name}: ${scroller.scrollTop}/${scroller.scrollHeight - scroller.clientHeight}`)
        scroller.addEventListener('scroll', () => record('scroll'))
        scroller.addEventListener('sand:scroll-intent', event => record((event as CustomEvent).detail))
        record('start')
        return events
      })
      if (touch) {
        const startY = Math.round(Math.max(visibleTop + 40, cy - 80))
        const endY = Math.min(options.viewport!.height - 140, startY + 240)
        await touchDrag(page, cx, startY, endY)
      } else {
        await page.mouse.move(cx, cy)
        await report.locator('body:hover').waitFor({ state: 'visible' })
        await page.mouse.wheel(0, -300)
      }

      await page.waitForFunction(events => events.some(event => event.startsWith('scroll:')), movement)
      const remaining = await settledFromEnd(page)
      expect(remaining, (await movement.jsonValue()).join(', ')).toBeGreaterThan(80)
      await expect(page.getByRole('button', { name: 'Jump to latest' }).isVisible()).resolves.toBe(true)
      if (touch) {
        await page.getByRole('button', { name: 'Details' }).click()
        await page.locator('[data-part="aside"][aria-label="Details"]').waitFor({ state: 'visible' })
        await page.getByRole('button', { name: 'Close Details' }).click()
      }
      await context.close()
    }, 60_000)
  })
}
