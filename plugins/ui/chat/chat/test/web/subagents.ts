import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser } from 'playwright'
import { newChat, type Reply, startSandbox } from './sandbox'

const WORKER_MS = 6000

const delegate = (text: string, label: string, model: string): Reply => ({
  text,
  call: { name: 'agent', input: { label, task: `${label}: find why the build is flaky`, does: 'build', background: true, model } },
})

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([delegate('Handing it to a lead.', 'Lead', 'lead/script'), { text: 'The lead is on it.' }, { text: 'Noted.' }], {
    sources: {
      lead: [delegate('Starting a worker.', 'Worker', 'worker/script'), { text: 'The worker is on it.' }, { text: 'The worker finished.' }],
      worker: [{ text: 'Found it.', afterMs: WORKER_MS }],
    },
  })
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test("a thread whose turn ended shows it is waiting on its subagent while that subagent's own subagent runs, until both finish", async () => {
  const page = await browser.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(sand.url)
  await newChat(page)
  const box = page.getByRole('textbox').first()
  await box.fill('Find why the build is flaky')
  await box.press('Enter')
  const waiting = page.getByText('Waiting on 1 subagent')

  await page.getByText('The lead is on it.').waitFor()
  await waiting.waitFor()
  expect(await page.getByRole('button', { name: 'Stop' }).count()).toBe(0)

  await page.getByText('Noted.').waitFor({ timeout: WORKER_MS + 15_000 })
  expect(await waiting.count()).toBe(0)
}, 60_000)
