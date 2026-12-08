import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser } from 'playwright'
import { startSandbox } from './sandbox'

const TINY_WEBM = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAPTEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggO97AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAn0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIbOTySYnwjJOcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QF9eEA4JCwgUC6gUCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WIbOTySYnwjJNnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVCBueBAKO5gQAAgFADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgIGxkFcMdITAFVYAP7+pXT/DlT6dvY/WpkY+fcAo5aBAGQA0QEAARAQABgAGFgv9AAIjoAAo5aBAMgA0QEAARAQABgAGFgv9AAIjoAAo5aBASwA0QEAARAQABgAGFgv9AAIjoAAo5aBAZAA0QEAARAQABgAGFgv9AAIjoAAo5aBAfQA0QEAARAQABgAGFgv9AAIjoAAo5aBAlgA0QEAARAQABgAGFgv9AAIjoAAo5aBArwA0QEAARAQFGAAYWC/0AAiOgAAo5aBAyAA0QEAARAQABgAGFgv9AAIjoAAo5aBA4QA0QEAARAQABgAGFgv9AAIjoAAo5aBA+gA0QEAARAQABgAGFgv9AAIjoAAo5aBBEwA0QEAARAQABgAGFgv9AAIjoAAo5aBBLAA0QEAARAQABgAGFgv9AAIjoAAo5aBBRQA0QEAARAQABgAGFgv9AAIjoAAo5aBBXgA0QEAARAQABgAGFgv9AAIjoAAo5aBBdwA0QEAARAQABgAGFgv9AAIjoAAo5aBBkAA0QEAARAQABgAGFgv9AAIjoAAo5aBBqQA0QEAARAQABgAGFgv9AAIjoAAo5aBBwgA0QEAARAQFGAAYWC/0AAiOgAAo5aBB2wA0QEAARAQABgAGFgv9AAIjoAAHFO7a5G7j7OBALeK94EB8YIBsfCBAw==',
  'base64',
)

const BROKEN_MP4 = Buffer.from('not-a-valid-video-stream')

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([{ text: 'Got the video' }, { text: 'Got the notes' }])
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('mobile attach menu offers Record a video, previews staged video, and plays it inline in chat', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.goto(sand.url)
  const box = page.getByRole('textbox').first()
  await box.waitFor()

  await page.getByRole('button', { name: 'Add' }).first().click()
  const menuItems = page.getByRole('menuitem')
  await page.getByRole('menuitem', { name: 'Record a video' }).waitFor()
  const labels = await menuItems.allInnerTexts()
  const photoIndex = labels.findIndex(text => text.includes('Take a photo'))
  const videoIndex = labels.findIndex(text => text.includes('Record a video'))
  expect(photoIndex).toBeGreaterThanOrEqual(0)
  expect(videoIndex).toBe(photoIndex + 1)

  const videoInput = page.locator('input[type="file"][accept="video/*"]').first()
  expect(await videoInput.count()).toBe(1)
  expect(await videoInput.evaluate(element => element.getAttribute('capture') ?? (element as HTMLInputElement).capture)).toBe('environment')

  await page.keyboard.press('Escape')

  await videoInput.setInputFiles({ name: 'clip.webm', mimeType: 'video/webm', buffer: TINY_WEBM })
  const preview = page.locator('[data-part="video-preview"]').first()
  await preview.waitFor()
  await preview.locator('[data-part="video-play"]').waitFor()
  await preview.locator('[data-part="video-duration"]').waitFor()
  expect(await preview.locator('[data-part="video-duration"]').innerText()).toBe('0:02')

  await videoInput.setInputFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: BROKEN_MP4 })
  const fallback = page.locator('[data-part="video-fallback"]').first()
  await fallback.waitFor()
  await page.locator('[data-part="video-preview"]').nth(1).locator('..').getByRole('button', { name: 'Remove' }).click()
  expect(await page.locator('[data-part="video-fallback"]').count()).toBe(0)

  await box.fill('watch this clip')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText('Got the video').first().waitFor({ timeout: 20_000 })

  const card = page.locator('[data-part="video-card"]').first()
  await card.waitFor()
  const video = card.locator('video')
  expect(await video.getAttribute('controls')).not.toBeNull()
  expect(await video.getAttribute('playsinline')).not.toBeNull()
  expect(await video.getAttribute('preload')).toBe('metadata')
  await page.waitForFunction(
    () => {
      const element = document.querySelector('[data-part="video-card"] video')
      return element instanceof HTMLVideoElement && element.readyState >= 1 && element.duration > 0
    },
    { timeout: 15_000 },
  )

  await page.reload()
  await page.locator('[data-part="video-card"] video').first().waitFor({ timeout: 20_000 })
  await page.waitForFunction(
    () => {
      const element = document.querySelector('[data-part="video-card"] video')
      return element instanceof HTMLVideoElement && element.src.includes('/media/') && element.readyState >= 1 && element.duration > 0
    },
    { timeout: 15_000 },
  )

  await page.locator('input[type="file"]').first().setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  await box.fill('plain file')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText('Got the notes').first().waitFor({ timeout: 20_000 })
  expect(await page.locator('[data-part="video-card"]').count()).toBe(1)
  expect(await page.getByText('notes.txt').first().isVisible()).toBe(true)

  await context.close()
}, 60_000)
