import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Page, type Response } from 'playwright'
import { newChat, startSandbox } from './sandbox'

const sample = 'const label = "a < b && c"\n  console.log(label)'

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([
    { text: 'Plain prose and `$x$` in code.\n\n```ts\n' + sample + '\n```' },
    { text: ['Inline $x', '^2$.\n\n$$y = \\sqrt{2}$$\n\n'], hold: true },
    { text: '```mermaid\nflowchart LR\nStart --> Finish\n```' },
  ], { features: ['math', 'mermaid'] })
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

const send = async (page: Page, message: string) => {
  await page.getByRole('textbox').first().fill(message)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

const katexChunks = async (scripts: Response[]) => {
  const bodies = await Promise.all(scripts.map(script => script.text()))
  return bodies.filter(body => body.includes('KaTeX parse error')).length
}

test('only formulas fetch KaTeX, shared by streamed math, diagrams and restored history', async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(15_000)
  const scripts: Response[] = []
  page.on('response', response => {
    if (response.request().resourceType() === 'script') scripts.push(response)
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => sessionStorage.setItem('clipboard', text),
      readText: async () => sessionStorage.getItem('clipboard'),
    } })
  })
  await page.goto(sand.url)
  await newChat(page)
  await send(page, 'Hello')
  await page.getByText('Plain prose', { exact: false }).first().waitFor()
  const code = page.locator('[data-part="agent-message"] pre').first()
  expect(await code.evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString()
  })).toBe(sample)
  const copy = code.locator('..').getByRole('button', { name: 'Copy', exact: true })
  await copy.click()
  await page.getByRole('button', { name: 'Copied', exact: true }).first().waitFor()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sample)
  await copy.waitFor()
  await page.waitForFunction(() => performance.now() > 3500)
  await page.waitForLoadState('networkidle')
  expect(await katexChunks(scripts)).toBe(0)

  await send(page, 'Show formulas')
  const inline = page.locator('.katex .msupsub').first()
  const display = page.locator('.katex-display .sqrt').first()
  await inline.waitFor()
  await display.waitFor()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await send(page, 'Show a diagram')
  await page.locator('svg .node').first().waitFor()
  expect(await katexChunks(scripts)).toBe(1)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await inline.waitFor()
  await display.waitFor()
  await page.locator('svg .node').first().waitFor()
  await page.close()
}, 60_000)
