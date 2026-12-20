import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright'
import { startSandbox } from './sandbox'

const LAYOUT_DELAY_MS = 200

const slowLayout = `(() => {
  const Native = window.ResizeObserver
  window.ResizeObserver = class extends Native {
    constructor(callback) {
      super((entries, observer) => (document.body.dataset.slow ? void setTimeout(() => callback(entries, observer), ${LAYOUT_DELAY_MS}) : callback(entries, observer)))
    }
  }
})()`

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([{ text: 'Ready.' }, { text: 'Done.' }], { features: ['voice'] })
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('what is typed right after New thread stays in the new thread, however late the page lays out', async () => {
  const page = await browser.newPage()
  await page.addInitScript(slowLayout)
  await page.goto(sand.url)
  await page.waitForURL(/view=draft/)
  await page.evaluate(() => (document.body.dataset.slow = 'yes'))
  await page.getByRole('button', { name: 'New thread' }).first().click()
  await page.getByRole('textbox').first().fill('hello')
  await page.waitForTimeout(LAYOUT_DELAY_MS * 2)
  expect(await page.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('false')
  await page.close()
}, 60_000)

async function delayDraftUntilSend(page: Page) {
  const reading = Promise.withResolvers<void>()
  const sent = Promise.withResolvers<void>()
  await page.routeWebSocket(/\/ws\b/, client => {
    const server = client.connectToServer()
    let read: number | undefined
    client.onMessage(message => {
      const request = JSON.parse(String(message)) as { type: string; id: number }
      if (request.type === 'drafts.read') read = request.id
      if (request.type === 'thread.send') sent.resolve()
      server.send(message)
    })
    server.onMessage(message => {
      const answer = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(message)))) as { type: string; id?: number }
      if (answer.type !== 'result' || answer.id !== read) return client.send(message)
      reading.resolve()
      void sent.promise.then(() => client.send(message))
    })
  })
  return reading
}

test('a late draft read cannot bring back the first word after Send', async () => {
  const phone = { width: 390, height: 844 }
  const page = await browser.newPage({ viewport: phone, isMobile: true, hasTouch: true })
  const reading = await delayDraftUntilSend(page)
  await page.clock.install()
  await page.goto(await sand.pairedUrl())
  await page.waitForURL(/view=draft/)
  await page.locator('[data-voice]').waitFor({ state: 'visible' })
  const box = page.getByRole('textbox', { name: 'Message' }).first()
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await box.fill('begin')
  await send.tap()
  await page.getByText('Ready.').first().waitFor()
  await box.fill('whatever')
  await page.clock.fastForward(500)
  await page.setViewportSize({ width: phone.height, height: phone.width })
  await reading.promise
  await page.setViewportSize(phone)
  await box.fill('whatever comes next')
  await send.tap()
  await page.getByText('Done.').first().waitFor()
  expect(await box.innerText()).not.toContain('whatever')
  await page.close()
}, 60_000)
