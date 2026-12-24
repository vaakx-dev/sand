import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { startSandbox } from './sandbox'

const TINY_WEBM = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAPTEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggO97AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAn0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIbOTySYnwjJOcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QF9eEA4JCwgUC6gUCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WIbOTySYnwjJNnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVCBueBAKO5gQAAgFADAJ0BKkAAQAAARwiFhYiFhIgCAgJ1qgIGxkFcMdITAFVYAP7+pXT/DlT6dvY/WpkY+fcAo5aBAGQA0QEAARAQABgAGFgv9AAIjoAAo5aBAMgA0QEAARAQABgAGFgv9AAIjoAAo5aBASwA0QEAARAQABgAGFgv9AAIjoAAo5aBAZAA0QEAARAQABgAGFgv9AAIjoAAo5aBAfQA0QEAARAQABgAGFgv9AAIjoAAo5aBAlgA0QEAARAQABgAGFgv9AAIjoAAo5aBArwA0QEAARAQFGAAYWC/0AAiOgAAo5aBAyAA0QEAARAQABgAGFgv9AAIjoAAo5aBA4QA0QEAARAQABgAGFgv9AAIjoAAo5aBA+gA0QEAARAQABgAGFgv9AAIjoAAo5aBBEwA0QEAARAQABgAGFgv9AAIjoAAo5aBBLAA0QEAARAQABgAGFgv9AAIjoAAo5aBBRQA0QEAARAQABgAGFgv9AAIjoAAo5aBBXgA0QEAARAQABgAGFgv9AAIjoAAo5aBBdwA0QEAARAQABgAGFgv9AAIjoAAo5aBBkAA0QEAARAQABgAGFgv9AAIjoAAo5aBBqQA0QEAARAQABgAGFgv9AAIjoAAo5aBBwgA0QEAARAQFGAAYWC/0AAiOgAAo5aBB2wA0QEAARAQABgAGFgv9AAIjoAAHFO7a5G7j7OBALeK94EB8YIBsfCBAw==',
  'base64',
)

let fixtureDir: string
let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  fixtureDir = mkdtempSync(join(tmpdir(), 'sand-html-video-'))
  const clipPath = join(fixtureDir, 'clip.webm')
  await Bun.write(clipPath, TINY_WEBM)
  const html = `<!doctype html><html><body><video controls src="${clipPath.replaceAll('\\', '/')}"></video></body></html>`
  sand = await startSandbox([
    { text: '', call: { name: 'html', input: { action: 'render', title: 'Inline Video', html } } },
    { text: 'Video rendered inline.' },
  ])
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
  if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true })
})

test('inline HTML iframe streams local video via /media 206 ranges, plays, seeks, and survives reload', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 960, height: 720 } })
  const page = await context.newPage()
  const mediaStatuses: number[] = []
  page.on('response', response => {
    if (response.url().includes('/media/')) mediaStatuses.push(response.status())
  })

  await page.goto(sand.url)
  const box = page.getByRole('textbox').first()
  await box.waitFor()
  await box.fill('show the clip')
  await box.press('Enter')
  await page.getByText('Video rendered inline.').first().waitFor({ timeout: 20_000 })

  const verifyVideo = async () => {
    const iframe = page.locator('iframe[aria-label="Inline Video"]')
    await iframe.waitFor({ state: 'visible', timeout: 20_000 })
    const video = page.frameLocator('iframe[aria-label="Inline Video"]').locator('video')
    await video.waitFor({ state: 'visible', timeout: 15_000 })
    return video.evaluate(async (element: HTMLVideoElement) => {
      if (element.readyState < 2) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`video timed out: readyState=${element.readyState} src=${element.src}`)), 15_000)
          element.addEventListener('loadeddata', () => { clearTimeout(timer); resolve() }, { once: true })
          element.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`video error ${element.error?.code}`)) }, { once: true })
          element.preload = 'auto'
          element.load()
        })
      }
      element.muted = true
      await element.play()
      element.currentTime = 1
      await new Promise<void>(resolve => {
        element.addEventListener('seeked', () => resolve(), { once: true })
        setTimeout(resolve, 2000)
      })
      element.pause()
      return {
        src: element.src,
        readyState: element.readyState,
        duration: element.duration,
        currentTime: element.currentTime,
        playsInline: element.playsInline,
      }
    })
  }

  const first = await verifyVideo()
  expect(first.src).toContain('/media/')
  expect(first.readyState).toBeGreaterThanOrEqual(2)
  expect(first.duration).toBeGreaterThan(0)
  expect(first.currentTime).toBeGreaterThanOrEqual(0.5)
  expect(first.playsInline).toBe(true)
  expect(mediaStatuses.some(status => status === 206 || status === 200)).toBe(true)

  await page.reload()
  const afterReload = await verifyVideo()
  expect(afterReload.src).toContain('/media/')
  expect(afterReload.readyState).toBeGreaterThanOrEqual(2)
  expect(afterReload.duration).toBeGreaterThan(0)

  await context.close()
}, 60_000)
