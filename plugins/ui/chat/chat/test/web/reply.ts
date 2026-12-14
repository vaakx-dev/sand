import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser } from 'playwright'
import { newChat, startSandbox } from './sandbox'

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([{ text: '# Hello from the thread\n\nA paragraph.\n\n- List item\n\n> A quotation.' }])
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('a reloaded thread invites a reply and keeps its typography without runtime utility styles', async () => {
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage()
  await page.goto(sand.url)
  await newChat(page)
  await page.getByRole('textbox').first().click()
  await page.keyboard.type('hi')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText('Hello from the thread').first().waitFor({ timeout: 10_000 })
  await page.waitForURL(/view=thread/)
  await page.reload()
  await page.getByText('Hello from the thread').first().waitFor({ timeout: 10_000 })
  const composer = page.locator('[data-part=composer]').first()
  await composer.getByText('Reply', { exact: true }).waitFor({ timeout: 10_000 })
  expect(await composer.innerText()).not.toContain('Ask anything')
  const prose = await page.getByRole('heading', { name: 'Hello from the thread' }).evaluate(heading => {
    for (const sheet of document.querySelectorAll<HTMLStyleElement>('style[data-vrui-utilities]')) sheet.disabled = true
    const style = (tag: string) => getComputedStyle(heading.parentElement!.querySelector(tag)!)
    return {
      heading: getComputedStyle(heading).fontSize,
      paragraph: style('p').marginBottom,
      indent: style('ul').paddingLeft,
      quote: style('blockquote').borderLeftWidth,
    }
  })
  expect(prose).toEqual({ heading: '16px', paragraph: '12px', indent: '20px', quote: '1px' })
  const reply = page.getByText('Hello from the thread', { exact: true }).filter({ visible: true }).first()
  await reply.evaluate(element => window.getSelection()?.selectAllChildren(element))
  await page.getByRole('button', { name: 'Quote in reply', exact: true }).click({ timeout: 5000 })
  await composer.getByText('Hello from the thread').waitFor({ timeout: 5000 })
  await page.close()
}, 60_000)
