import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import type { Composer, ComposerView } from '@sand/composer/contract'
import { newChat, startSandbox } from './sandbox'

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([{ text: 'Hello from the thread' }, { text: 'Hello from the thread' }])
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

async function delayEditor(page: Page) {
  const editorLoads = Promise.withResolvers<void>()
  await page.route(
    url => url.pathname.startsWith('/assets/chunk-'),
    async route => {
      await editorLoads.promise
      await route.continue()
    },
  )
  await page.reload()
  return editorLoads.resolve
}

const empty = { visible: '', draft: '' }

async function draft(box: Locator) {
  return box.evaluate(node => {
    const content = node.cloneNode(true) as HTMLElement
    content.querySelector('.cm-placeholder')?.remove()
    return { visible: content.textContent, draft: window.sand.get<{ value(): string }>({ id: 'composer' })?.value() }
  })
}

test('what is typed and edited before the editor has loaded shows at once, stays and sends', async () => {
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage()
  await page.goto(sand.url)
  await newChat(page)
  const release = await delayEditor(page)
  const box = page.getByRole('textbox').first()
  await box.click()
  await page.keyboard.type('hello wrld')
  await page.keyboard.press('Control+Backspace')
  await page.keyboard.type('world')
  await page.keyboard.press('Enter')
  await page.keyboard.type('again')
  await page.getByText('again').first().waitFor()
  release()
  await page.locator('.cm-content').waitFor()
  expect(await box.innerText()).toBe('hello world\nagain')
  const send = page.getByRole('button', { name: 'Send' })
  await page.waitForFunction(() => document.querySelector('[aria-label="Send"]')?.getAttribute('aria-disabled') === 'false', undefined, { timeout: 10_000 })
  await send.click()
  expect(await draft(box)).toEqual(empty)
  await page.getByText('Hello from the thread').first().waitFor({ timeout: 10_000 })
  await page.reload()
  await page.getByText('Hello from the thread').first().waitFor()
  await page.waitForLoadState('networkidle')
  expect(await draft(box)).toEqual(empty)
  await page.close()
}, 60_000)

test('sending during composition clears the field before the editor loads and releases the next draft', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await page.goto(await sand.pairedUrl())
  await page.waitForURL(/view=draft/)
  const release = await delayEditor(page)
  try {
    const box = page.getByRole('textbox', { name: 'Message' }).first()
    await box.tap()
    const ime = await page.context().newCDPSession(page)
    const text = 'Review the launch plan'
    await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    expect(await draft(box)).toEqual({ visible: text, draft: text })
    await page.getByRole('button', { name: 'Send', exact: true }).tap()
    expect(await draft(box)).toEqual(empty)
    await page.getByText('Hello from the thread').first().waitFor()
    expect(await draft(box)).toEqual(empty)
    release()
    await page.locator('.cm-content').waitFor()
    expect(await draft(box)).toEqual(empty)
    await box.tap()
    await page.keyboard.type('Next draft')
    expect(await draft(box)).toEqual({ visible: 'Next draft', draft: 'Next draft' })
  } finally {
    release()
    await page.close()
  }
}, 60_000)

test('dictation commits the phone IME draft even without compositionend', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
  await page.goto(await sand.pairedUrl())
  await page.waitForURL(/view=draft/)
  const release = await delayEditor(page)
  try {
    const box = page.getByRole('textbox', { name: 'Message' }).first()
    await box.tap()
    const ime = await page.context().newCDPSession(page)
    await ime.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
    await box.evaluate(node => node.addEventListener('compositionend', event => event.stopImmediatePropagation(), true))
    release()
    await page.waitForLoadState('networkidle')
    expect(await box.getAttribute('contenteditable')).toBe('plaintext-only')
    const dictation = await page.evaluateHandle(async () => {
      const composer = window.sand.get<Composer>({ id: 'composer' })!
      const view = Promise.withResolvers<ComposerView>()
      const remove = composer.shared('end', here => {
        view.resolve(here)
        return null
      })
      const here = await view.promise
      remove()
      return { target: here.beginDictation() }
    })
    await page.locator('.cm-content').waitFor({ timeout: 5000 })
    await dictation.evaluate(async ({ target }) => {
      const take = await target
      take.commit('続き')
      take.release()
    })
    expect(await draft(box)).toEqual({ visible: 'かな 続き', draft: 'かな 続き' })
  } finally {
    release()
    await page.close()
  }
}, 60_000)

test('the phone field saves input while the editor loads and waits for the IME to commit', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  await page.goto(sand.url)
  await page.waitForURL(/view=draft/)
  const release = await delayEditor(page)
  try {
    const box = page.getByRole('textbox').first()
    await box.click()
    const ime = await page.context().newCDPSession(page)
    await ime.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 })
    expect(await page.evaluate(() => window.sand.get<{ value(): string }>({ id: 'composer' })?.value())).toBe('かな')
    const loaded = page.waitForResponse(response => response.url().includes('/assets/chunk-'))
    release()
    await loaded
    await page.waitForLoadState('networkidle')
    expect(await box.getAttribute('contenteditable')).toBe('plaintext-only')
    await ime.send('Input.insertText', { text: '仮名' })
    await page.locator('.cm-content').waitFor()
    expect(await box.innerText()).toBe('仮名')
  } finally {
    release()
    await page.close()
  }
}, 60_000)
