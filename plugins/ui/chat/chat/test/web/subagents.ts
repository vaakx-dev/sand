import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser } from 'playwright'
import { newChat, type Reply, startSandbox } from './sandbox'

const WORKER_MS = 6000

const delegate = (text: string, name: string, model: string): Reply => ({
  text,
  call: { name: 'agent_create', input: { role: 'sub', name, prompt: `${name}: find why the build is flaky`, model, notify: false } },
})

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([delegate('Handing it to a lead.', 'Lead', 'lead/script'), { text: 'The lead is on it.' }], {
    sources: {
      lead: [{ text: 'Found it.', afterMs: WORKER_MS }],
    },
  })
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('a thread whose turn ended shows it is waiting on its subagent while that subagent runs, until it finishes', async () => {
  const page = await browser.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(sand.url)
  await newChat(page)
  const box = page.getByRole('textbox').first()
  await box.fill('Find why the build is flaky')
  await box.press('Enter')
  const waiting = page.getByRole('button', { name: 'Waiting on 1 subagent' })

  await page.getByText('The lead is on it.').waitFor()
  await waiting.waitFor()
  expect(await page.getByRole('button', { name: 'Stop', exact: true }).count()).toBe(0)
  await page.locator('[data-part="aside"][aria-label="Details"]').getByRole('button', { name: 'Stop Lead', exact: true }).waitFor()
  expect(await page.locator('[data-part="sidebar"]').getByText('Lead').count()).toBe(0)

  await waiting.click()
  const aside = page.locator('[data-part="aside"][aria-label="Side panel"]')
  await aside.getByText('Running', { exact: true }).waitFor()
  await aside.getByText('Lead').waitFor()

  await waiting.waitFor({ state: 'detached', timeout: WORKER_MS + 15_000 })
  expect(await waiting.count()).toBe(0)
  await aside.getByText('Recent', { exact: true }).waitFor()
  await aside.getByText('Lead').waitFor()
}, 60_000)
