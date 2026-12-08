import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'

const main = join(import.meta.dir, '../../../../../../apps/sand/src/main.ts')

const sand = async (home: string, ...args: string[]) => {
  const run = Bun.spawn([process.execPath, main, '--home', home, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  if (code !== 0) throw new Error(`sand ${args.join(' ')} failed: ${err || out}`)
  return out
}

const printed = (out: string, pattern: RegExp) => {
  const found = out.match(pattern)?.[1]?.trim()
  if (!found) throw new Error(`sand sandbox printed no ${pattern}:\n${out}`)
  return found
}

const asideLayout = (page: Page) =>
  page.evaluate(() => {
    const aside = document.querySelector('[data-part="aside"]')
    if (!aside) throw new Error('aside not found')
    const rows = [...aside.querySelectorAll('.flex.min-w-0.flex-col.gap-1 > *')].map(node => {
      const box = node.getBoundingClientRect()
      return { top: Math.round(box.top), bottom: Math.round(box.bottom) }
    })
    const box = aside.getBoundingClientRect()
    return { height: Math.round(box.height), rows }
  })

let box: string
let url: string
let browser: Browser

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-model-popover-'))
  await Bun.write(
    join(home, 'sandbox.toml'),
    `[features]

[[plugins.replay.sources]]
id = "acme"
label = "Acme"
models = [
  { name = "atlas-pro", label = "Atlas Pro", efforts = ["none", "low", "medium", "high", "xhigh", "max"], context = 1000000 },
  { name = "atlas-fast", label = "Atlas Fast", efforts = ["low", "medium", "high"], context = 256000 }
]
replies = [[{ type = "text", text = "Build finished." }]]

[plugins.model.default]
model = "acme/atlas-pro"
effort = "medium"

[plugins.thread-titles]
enabled = false
`,
  )
  const out = await sand(home, 'sandbox')
  rmSync(home, { recursive: true, force: true })
  box = printed(out, /throwaway sand \(pid \d+\) in (.+)$/m)
  url = printed(out, /open it paired: (\S+)/)
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  if (!box) return
  await sand(box, 'stop')
  rmSync(box, { recursive: true, force: true })
})

test('model picker opens as a floating popover without shifting sibling rows in Details', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await page.goto(url)
  await page.getByRole('button', { name: 'New thread' }).first().click()
  await page.getByRole('textbox').first().fill('status')
  await page.getByRole('button', { name: 'Send' }).click({ timeout: 10_000 })
  await page.getByText('Build finished.').first().waitFor({ timeout: 10_000 })

  const aside = page.locator('[data-part="aside"]').first()
  if ((await aside.count()) === 0) {
    await page.getByRole('button', { name: /details/i }).first().click()
    await aside.waitFor({ timeout: 10_000 })
  }

  const trigger = aside.locator('button[aria-label^="Model:"]').first()
  await trigger.waitFor({ timeout: 10_000 })
  const closedLayout = await asideLayout(page)
  expect(closedLayout.rows.length).toBeGreaterThanOrEqual(2)

  await trigger.click()
  const menu = page.locator('[role="menu"]').first()
  await menu.waitFor({ timeout: 10_000 })
  await page.getByPlaceholder('Search all models').waitFor({ timeout: 10_000 })

  const openLayout = await asideLayout(page)
  expect(openLayout).toEqual(closedLayout)

  const geometry = await page.evaluate(() => {
    const asideNode = document.querySelector('[data-part="aside"]')!
    const menuNode = document.querySelector('[role="menu"]')!
    const menuBox = menuNode.getBoundingClientRect()
    const radios = [...menuNode.querySelectorAll('[role="radio"]')].map(node => Math.round(node.getBoundingClientRect().top))
    return {
      insideAside: asideNode.contains(menuNode),
      left: menuBox.left,
      right: menuBox.right,
      top: menuBox.top,
      bottom: menuBox.bottom,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      effortRows: new Set(radios).size,
    }
  })

  expect(geometry.insideAside).toBe(false)
  expect(geometry.left).toBeGreaterThanOrEqual(8)
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth - 8)
  expect(geometry.top).toBeGreaterThanOrEqual(8)
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight - 8)
  expect(geometry.effortRows).toBe(1)

  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached', timeout: 5_000 })

  await trigger.click()
  await menu.waitFor({ timeout: 10_000 })
  await page.mouse.click(20, 20)
  await menu.waitFor({ state: 'detached', timeout: 5_000 })

  await trigger.click()
  await menu.waitFor({ timeout: 10_000 })
  await menu.getByText('Atlas Fast').click()
  await menu.waitFor({ state: 'detached', timeout: 5_000 })
  await trigger.getByText('Atlas Fast').waitFor({ timeout: 5_000 })
  expect(await trigger.textContent()).toContain('Atlas Fast')
}, 90_000)
