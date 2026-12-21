import { pageScript } from '../../src/pages/build'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'

const widths = [320, 360, 390, 1280]

const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>kit gallery</title></head>
<body><script type="module" src="/page.js"></script></body>
</html>`

let server: ReturnType<typeof Bun.serve>
let browser: Browser

beforeAll(async () => {
  const script = await pageScript(join(import.meta.dir, 'page.tsx'))
  server = Bun.serve({
    port: 0,
    fetch: request =>
      new URL(request.url).pathname === '/page.js'
        ? new Response(script, { headers: { 'content-type': 'text/javascript' } })
        : new Response(html, { headers: { 'content-type': 'text/html' } }),
  })
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  server?.stop(true)
})

describe.each(widths)('at %ipx wide', width => {
  test('every component renders without errors', async () => {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text())
    })
    await page.goto(server.url.href)
    await page.getByRole('heading', { name: 'Kit' }).waitFor()
    const sections = await page
      .locator('section[aria-label]')
      .evaluateAll(nodes => nodes.map(node => [node.getAttribute('aria-label'), node.getBoundingClientRect().height] as const))
    expect(sections.filter(([, height]) => height === 0)).toEqual([])
    const pageRightOf = (text: string) =>
      page
        .locator('section[aria-label="Work row"]')
        .getByText(text, { exact: true })
        .evaluate(node => Math.round(node.getBoundingClientRect().right))
    expect(await pageRightOf('#214')).toBe(await pageRightOf('12m'))
    await page.getByRole('button', { name: /Waiting/ }).click()
    await page.getByRole('menu').waitFor()
    await page.waitForTimeout(300)
    const menu = page.getByRole('menu')
    expect(await menu.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
    expect(await menu.evaluate(node => node.getBoundingClientRect().right <= innerWidth)).toBe(true)
    const rightOf = (text: string | RegExp) => menu.getByText(text, { exact: true }).evaluate(node => Math.round(node.getBoundingClientRect().right))
    const branch = 'fix/harbor-tide-tables-on-small-screens'
    expect(await rightOf(branch)).toBe(await rightOf(/^1m \d+s$/))
    const label = menu.getByText(branch, { exact: true })
    expect(await label.evaluate(node => node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis')).toBe(true)
    const folder = menu.getByText('harbor-tide-tables', { exact: true })
    const centers = await Promise.all(
      [menu.locator('img'), folder, menu.getByTitle(branch).locator('svg'), label].map(item =>
        item.evaluate(node => {
          const box = node.getBoundingClientRect()
          return box.y + box.height / 2
        }),
      ),
    )
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1)
    expect(await folder.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(errors).toEqual([])
    await page.close()
  }, 30_000)
})

test('a touch menu taller than a landscape phone stays on screen and scrolls to its last item', async () => {
  const page = await browser.newPage({ viewport: { width: 740, height: 340 }, hasTouch: true })
  await page.goto(server.url.href)
  const sample = page.locator('section[aria-label="Menus"]')
  await sample.scrollIntoViewIfNeeded()
  await sample.getByRole('button', { name: 'More actions' }).tap()
  const menu = page.getByRole('menu')
  await menu.waitFor()
  await page.waitForTimeout(300)
  const title = page.getByRole('dialog').getByText('Fix the flaky cache test', { exact: true })
  expect(await title.evaluate(node => node.getBoundingClientRect().top >= 0)).toBe(true)
  const last = menu.getByRole('menuitem', { name: 'Delete' })
  await last.scrollIntoViewIfNeeded()
  expect(await last.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
  await page.close()
}, 30_000)

test('pressing the more button again closes its menu', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(server.url.href)
  const more = page.locator('section[aria-label="Menus"]').getByRole('button', { name: 'More actions' })
  await more.click()
  await page.getByRole('menu').waitFor()
  await more.click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await page.close()
}, 30_000)

test('bound fields update their label and the action follows both controls', async () => {
  const page = await browser.newPage()
  await page.goto(server.url.href)
  const save = page.getByRole('button', { name: 'Save' })
  expect(await save.isDisabled()).toBe(true)
  await page.getByRole('textbox', { name: 'Name' }).fill('Harbor')
  await page.getByText('Harbor', { exact: true }).waitFor()
  expect(await save.isDisabled()).toBe(true)
  await page.getByText('Publish', { exact: true }).click()
  expect(await page.getByRole('switch').isChecked()).toBe(true)
  expect(await save.isEnabled()).toBe(true)
  await page.close()
}, 30_000)

test('touch choices stay inside the sheet and menu labels align with or without an icon', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await page.goto(server.url.href)
  await page.locator('section[aria-label="Menus"]').getByRole('button', { name: 'More actions' }).tap()
  const menu = page.getByRole('menu')
  await menu.getByText('Weekend reports').waitFor()
  const left = (text: string) => menu.getByText(text, { exact: true }).evaluate(node => node.getBoundingClientRect().left)
  expect(await left('Copy link')).toEqual(await left('Fork thread'))
  expect(await left('Copy link')).toEqual(await left('Move to project'))
  expect(await menu.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await menu.getByText('Weekend reports').tap()
  await menu.waitFor({ state: 'detached' })
  await page.close()
}, 30_000)

test('a destructive menu action runs only after confirmation, never on opening or cancelling', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await page.goto(server.url.href)
  const sample = page.locator('section[aria-label="Menus"]')
  await sample.getByRole('button', { name: 'More actions' }).tap()
  const menu = page.getByRole('menu')
  const remove = menu.getByRole('menuitem', { name: 'Delete' })
  await remove.tap()
  await menu.getByRole('button', { name: 'Cancel' }).tap()
  await remove.waitFor()
  expect(await sample.getByText('Thread deleted').count()).toBe(0)
  await remove.tap()
  await menu.getByRole('button', { name: 'Delete' }).tap()
  await sample.getByText('Thread deleted').waitFor()
  await page.close()
}, 30_000)
