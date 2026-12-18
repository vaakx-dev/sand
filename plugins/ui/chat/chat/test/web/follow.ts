import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'
import { newChat, startSandbox, type Reply } from './sandbox'

interface Place {
  fromEnd: number
  anchor: string
  offset: number
}

const paragraph = (n: number, at: number) => `Reply ${n} paragraph ${at + 1}: ${'lorem ipsum dolor sit amet '.repeat(8)}`
const paragraphs = (n: number) => Array.from({ length: 6 }, (_, at) => paragraph(n, at)).join('\n\n')

const seeded = 32
const follows = 5
const streamedParagraphs = 30
const SLOW_STEP_PX = 5
const SLOW_STEPS = 40
const SLOW_STEP_GAP_MS = 30
const STILL_FRAMES = 30
const PAST_SCROLL_INTENT_MS = 600
const sizes: { name: string; options: BrowserContextOptions }[] = [
  { name: 'desktop', options: { viewport: { width: 1440, height: 900 } } },
  { name: 'phone', options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
]
const LAYOUT_NUDGE_PX = 300
const GROWN_ABOVE_PX = 400
const perSize = follows + 2
const held = sizes.map((_, at) => seeded + at * perSize + follows + 1)
const streamed = sizes.map((_, at) => seeded + (at + 1) * perSize)
const replyFor = (n: number): Reply => {
  if (streamed.includes(n)) return { text: Array.from({ length: streamedParagraphs }, (_, at) => `${paragraph(n, at)}\n\n`) }
  return { text: paragraphs(n), hold: held.includes(n) }
}
const replies: Reply[] = Array.from({ length: seeded + sizes.length * perSize }, (_, at) => replyFor(at + 1))

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser
let state: string
let other: Page
let thread: string
let reply = 0

const scroller = `(() => {
  let el = [...document.querySelectorAll('p')].find(p => p.textContent?.startsWith('Reply ') && p.checkVisibility())
  while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement
  return el
})()`

const placeNow = `(() => {
    const el = ${scroller}
    const top = el.getBoundingClientRect().top
    const first = [...el.querySelectorAll('p')].find(p => p.getBoundingClientRect().bottom > top + 1 && p.textContent.startsWith('Reply'))
    return { fromEnd: Math.round(el.scrollHeight - el.clientHeight - el.scrollTop), anchor: first.textContent.slice(0, 20), offset: Math.round(first.getBoundingClientRect().top - top) }
  })()`

const place = (page: Page) => page.evaluate(placeNow) as Promise<Place>

const stillFor = (frames: number) => `new Promise(done => {
  let last = ''
  let still = 0
  const look = () => {
    const { anchor, offset } = ${placeNow}
    const now = anchor + offset + ':' + ${scroller}.scrollTop
    still = now === last ? still + 1 : 0
    last = now
    if (still >= ${frames}) return done()
    requestAnimationFrame(look)
  }
  look()
})`

const settled = async (page: Page) => {
  await page.evaluate(stillFor(STILL_FRAMES))
  return place(page)
}

const overScroller = (page: Page) => page.locator('[data-part="transcript"]:visible').hover({ force: true })

const scrollTo = async (page: Page, fromEnd: number) => {
  await overScroller(page)
  await page.mouse.wheel(0, (await place(page)).fromEnd - fromEnd)
  await Bun.sleep(PAST_SCROLL_INTENT_MS)
}

const layoutNudge = (page: Page) => page.evaluate(`${scroller}.scrollTop -= ${LAYOUT_NUDGE_PX}`)

const growRowsAbove = (page: Page) =>
  page.evaluate(`(() => {
    const first = [...document.querySelectorAll('p')].find(p => p.textContent?.startsWith('Reply '))
    const spacer = document.createElement('div')
    spacer.style.height = '${GROWN_ABOVE_PX}px'
    first.before(spacer)
  })()`)

const away = async (page: Page, meanwhile: () => Promise<unknown>) => {
  const sidebar = page.getByRole('button', { name: 'Show the sidebar' }).first()
  if (await sidebar.isVisible()) await sidebar.click()
  await page.getByRole('button', { name: 'New thread' }).first().dispatchEvent('click')
  await page.waitForURL(/view=draft/)
  await page.locator('[data-part="transcript"]:visible').waitFor({ state: 'hidden' })
  await meanwhile()
  await page.goBack()
  await page.waitForURL(thread)
  await page.getByText(/^Reply \d+ paragraph/).first().waitFor()
}

const sent = async (text: string) => {
  reply++
  const box = other.getByRole('textbox').first()
  await box.fill(text)
  await box.press('Enter')
}

const replied = async (page: Page, text: string) => {
  await sent(text)
  await page.getByText(`Reply ${reply} paragraph 6`).waitFor({ state: 'attached' })
}

const slowlyUp = async (page: Page) => {
  await overScroller(page)
  for (let step = 0; step < SLOW_STEPS; step++) {
    await page.mouse.wheel(0, -SLOW_STEP_PX)
    await Bun.sleep(SLOW_STEP_GAP_MS)
  }
}

beforeAll(async () => {
  sand = await startSandbox(replies)
  browser = await chromium.launch()
  const pairing = await browser.newContext(sizes[0]!.options)
  other = await pairing.newPage()
  await other.goto(sand.url)
  await newChat(other)
  await replied(other, 'message 1')
  await other.waitForURL(/view=thread/)
  state = JSON.stringify(await pairing.storageState())
  thread = other.url()
  for (let n = 2; n <= seeded; n++) await replied(other, `message ${n}`)
}, 180_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

for (const { name, options } of sizes) {
  describe(`a thread on a ${name}`, () => {
    let page: Page

    beforeAll(async () => {
      page = await (await browser.newContext({ ...options, storageState: JSON.parse(state) })).newPage()
      page.setDefaultTimeout(10_000)
    }, 30_000)

    test('opens at the end and stays there as replies arrive', async () => {
      await page.goto(thread)
      await page.getByText(`Reply ${reply} paragraph 6`).waitFor({ state: 'attached' })
      expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
      for (let follow = 0; follow < follows; follow++) {
        await replied(page, `follow ${reply + 1}`)
        expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
      }
    }, 90_000)

    test('older pages keep their anchor and a bounded set of messages in both directions', async () => {
      await scrollTo(page, 350)
      const transcript = page.locator('[data-part="transcript"]:visible').first()
      const result = await transcript.evaluate(async node => {
        const frame = () => new Promise(requestAnimationFrame)
        const top = node.getBoundingClientRect().top
        const reachedFirst = () => Boolean(node.textContent?.includes('Reply 1 paragraph'))
        let peak = 0
        let drift = 0
        for (let step = 0; step < 90; step++) {
          node.scrollTop -= node.clientHeight * 0.8
          const anchor = [...node.querySelectorAll('p')].find(row => row.getBoundingClientRect().bottom > top)
          const before = anchor?.getBoundingClientRect().top
          await frame()
          await frame()
          await frame()
          if (anchor && before !== undefined) drift = Math.max(drift, Math.abs(anchor.getBoundingClientRect().top - before))
          peak = Math.max(peak, node.querySelectorAll('[data-part="agent-message"]').length)
          if (node.scrollTop === 0 && reachedFirst()) break
        }
        const first = reachedFirst()
        const recent = node.querySelector('[data-part="agent-message"]')
        await new Promise(resolve => setTimeout(resolve, 600))
        node.scrollTop += node.clientHeight
        await frame()
        await frame()
        return { first, drift, peak, retained: recent?.isConnected }
      })
      expect(result.first).toBe(true)
      expect(result.drift).toBeLessThanOrEqual(1)
      expect(result.peak).toBeLessThan(seeded)
      expect(result.retained).toBe(true)
      await page.getByRole('button', { name: 'Jump to latest' }).click()
      expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
    }, 45_000)

    test('reading above keeps its place while a reply streams in and its turn ends', async () => {
      await scrollTo(page, 1500)
      const before = await place(page)
      await replied(page, 'stream')
      expect(await settled(page)).toEqual({ ...before, fromEnd: expect.any(Number) })
      await other.getByRole('button', { name: 'Stop' }).click()
      expect(await settled(page)).toEqual({ ...before, fromEnd: expect.any(Number) })
    }, 60_000)

    test('scrolling up slowly while a reply streams in lets go of the end', async () => {
      await scrollTo(page, 0)
      await sent('slow')
      await page.getByText(`Reply ${reply} paragraph 2`).waitFor({ state: 'attached' })
      const editor = page.locator('[data-part="composer"]:visible [role="textbox"]')
      await editor.click()
      await page.keyboard.type('a draft during the reply', { delay: 20 })
      expect(await editor.innerText()).toContain('a draft during the reply')
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      await slowlyUp(page)
      const before = await place(page)
      expect(await settled(page)).toEqual({ ...before, fromEnd: expect.any(Number) })
      expect((await place(page)).fromEnd).toBeGreaterThan(before.fromEnd)
      await expect(page.getByRole('button', { name: 'Jump to latest' }).isVisible()).resolves.toBe(true)
      await page.getByText(`Reply ${reply} paragraph ${streamedParagraphs}`).waitFor({ state: 'attached', timeout: 20_000 })
    }, 60_000)

    test('a chat at the end stays there through layout shifts, leaving and coming back', async () => {
      await page.getByRole('button', { name: 'Jump to latest' }).click()
      await layoutNudge(page)
      expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
      await away(page, () => growRowsAbove(page))
      expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
    }, 30_000)

    test('returning from older history restores the latest window', async () => {
      await using reader = await page.context().newPage()
      await reader.goto(thread)
      const latest = reader.getByText(`Reply ${reply} paragraph ${streamedParagraphs}`)
      await latest.waitFor({ state: 'attached' })
      expect((await settled(reader)).fromEnd).toBeLessThanOrEqual(2)
      await scrollTo(reader, 1500)
      await reader.waitForFunction(text => {
        const node = document.querySelector('[data-part="transcript"]')!
        if (!node.textContent?.includes(text)) return true
        node.scrollTop = 0
        return false
      }, `Reply ${reply} paragraph ${streamedParagraphs}`)
      await away(reader, () => growRowsAbove(reader))
      await latest.waitFor({ state: 'attached' })
      expect((await settled(reader)).fromEnd).toBeLessThanOrEqual(2)
    }, 30_000)

    test('growing the composer keeps the latest message above it and the jump button clear', async () => {
      expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
      const measure = () =>
        page.evaluate(() => {
          const el = [...document.querySelectorAll('[data-part="transcript"]')].find(node => node.checkVisibility())!
          const comp = [...document.querySelectorAll('[data-part="composer"]')].find(node => node.checkVisibility())!
          const last = [...el.querySelectorAll('p')].filter(p => p.textContent?.startsWith('Reply ') && p.checkVisibility()).at(-1)!
          const jump = [...document.querySelectorAll('button[aria-label="Jump to latest"]')].find(node => node.checkVisibility())
          return {
            scrollerBottom: el.getBoundingClientRect().bottom,
            composerTop: comp.getBoundingClientRect().top,
            composerBottom: comp.getBoundingClientRect().bottom,
            composerHeight: comp.getBoundingClientRect().height,
            lastBottom: last.getBoundingClientRect().bottom,
            jumpBottom: jump?.getBoundingClientRect().bottom ?? null,
          }
        })
      const before = await measure()
      expect(before.scrollerBottom).toBeGreaterThanOrEqual(before.composerBottom)
      expect(before.lastBottom).toBeLessThanOrEqual(before.composerTop)

      const box = page.locator('[data-part="composer"]:visible [role="textbox"]')
      await box.click()
      for (let line = 1; line <= 4; line++) {
        await page.keyboard.type(`line ${line}`)
        await page.keyboard.press('Shift+Enter')
      }
      await page.keyboard.type('line 5')
      expect((await settled(page)).fromEnd).toBeLessThanOrEqual(2)
      const grown = await measure()
      expect(grown.composerHeight).toBeGreaterThan(before.composerHeight)
      expect(grown.lastBottom).toBeLessThanOrEqual(grown.composerTop)

      await scrollTo(page, 600)
      const awayMeasure = await measure()
      expect(awayMeasure.jumpBottom).not.toBeNull()
      expect(awayMeasure.jumpBottom!).toBeLessThanOrEqual(awayMeasure.composerTop)
      await box.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
    }, 30_000)
  })
}
