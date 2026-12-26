import { startSandbox } from '@sand/harness/sandbox'
import type { Shell } from '@sand/ui-shell/contract'
import { expect, test } from 'bun:test'
import { chromium } from 'playwright'
import { day, encodeCompactHistory, encodeCompactSummary, hourKey, type UsageSummary } from '@sand/usage/contract'
import { accounts as sample, history as steady, now } from '../forecast-fixture'

test('observed paths stay connected at resets and the Now strip clears the chart on desktop and phone', async () => {
  const codex = sample[1]!
  const idle = { ...codex, key: 'idle', source: 'idle', kind: 'idle', label: 'Idle', provider: 'idle' }
  const accounts = [...sample, idle]
  const history = structuredClone(steady)
  history.since = now - 8 * day
  for (const period of history.periods) period.accounts[codex.key] = { cost: 0, tokens: 100 }
  history.periods.unshift({ key: hourKey(now - 7 * day), accounts: { [codex.key]: { cost: 1, tokens: 100 } } })
  const sand = await startSandbox('[features]\n')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
    await page.clock.setFixedTime(now)
    await page.routeWebSocket(/\/ws\b/, client => {
      const server = client.connectToServer()
      client.onMessage(message => {
        const { type, id } = JSON.parse(String(message))
        if (type === 'usage.history') return client.send(JSON.stringify({ type: 'result', id, result: { accounts, ...history } }))
        if (type === 'usage.history.slim') return client.send(JSON.stringify({ type: 'result', id, result: encodeCompactHistory({ accounts, ...history }, 'hist-rev-1', true) }))
        server.send(message)
      })
      server.onMessage(message => client.send(message))
    })
    await page.goto(sand.url)
    await page.waitForFunction(() => window.sand?.get<Shell>({ id: 'shell' }))
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })!.open({ kind: 'usage' }))
    const name = 'Antigravity · Claude and GPT models'
    const row = page.getByRole('button', { name: new RegExp(name) })
    const label = row.getByText(name, { exact: true })
    const reading = row.getByText('98% left', { exact: true })
    const verdict = row.getByText(/left by/)
    await verdict.waitFor()
    expect(await label.getAttribute('title')).toBe(name)
    expect(await label.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true)
    const bounds = (await label.boundingBox())!
    for (const metric of [reading, verdict]) {
      const box = (await metric.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(bounds.y)
      expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }
    expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)

    const section = page.locator('.ui-tile').filter({ has: page.getByRole('img', { name: /limit left, with forecast/ }) })
    expect(await section.getByRole('button', { name: /Codex/ }).count()).toBe(1)
    const graph = section.getByRole('img', { name: /limit left, with forecast/ })
    expect(await section.getByText('Now', { exact: true }).count()).toBe(1)
    expect(await graph.locator('line[stroke-dasharray="2 3"]').count()).toBe(1)
    const resets = graph.locator('..').getByTitle('Quota reset')
    expect(await resets.count()).toBe(3)
    expect(await graph.locator('circle').count()).toBe(0)
    const paths = graph.locator(':scope > g > path[stroke-width]:not([stroke-dasharray])')
    expect(await paths.count()).toBe(3)
    for (const path of await paths.all()) expect((await path.getAttribute('d'))?.match(/M/g)).toHaveLength(1)
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      const label = (await graph.locator('..').getByText('Now', { exact: true }).boundingBox())!
      const grid = (await graph.locator('line').first().boundingBox())!
      expect(label.y + label.height).toBeLessThan(grid.y)
      for (const reset of await resets.all()) {
        const dot = (await reset.boundingBox())!
        expect(dot.width).toBeGreaterThan(0)
        expect(dot.width).toBe(dot.height)
        expect(dot.y).toBeCloseTo(grid.y + grid.height / 2, 1)
        expect(await reset.evaluate(el => parseFloat(getComputedStyle(el).borderRadius))).toBeGreaterThanOrEqual(dot.width / 2)
      }
    }
    expect(await section.locator('path[stroke-width][stroke-dasharray]').count()).toBe(3)
    const status = section.getByText('Not enough usage yet')
    expect(await status.count()).toBe(1)
    await page.setViewportSize({ width: 320, height: 844 })
    await page.addStyleTag({ content: 'html { font-size: 22px !important }' })
    expect(await label.evaluate(el => el.clientWidth)).toBeGreaterThan(0)
    const card = (await section.boundingBox())!
    for (const text of [verdict, status]) {
      const box = (await text.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width)
    }
  } finally {
    await browser.close()
    await sand.stop()
  }
}, 60_000)

test('usage page supports 24h range, clickable model isolation, and instant SWR tab switching', async () => {
  const summaryPayload = (cost: number, bucket: 'day' | 'hour' = 'day') => ({
    since: now - (bucket === 'hour' ? 23 * 3_600_000 : 29 * day),
    until: now,
    bucket,
    zone: 'UTC',
    total: {
      usage: { input: 200_000, output: 150_000, cacheRead: 1_800_000, cacheWrite: 0 },
      turns: 42,
      cost,
      billed: 0,
      unpriced: 0,
    },
    accounts: sample,
    models: [
      {
        model: 'claude-sonnet',
        name: 'claude-sonnet',
        label: 'Claude Sonnet',
        provider: 'anthropic',
        account: sample[0]!.key,
        usage: { input: 120_000, output: 90_000, cacheRead: 1_200_000, cacheWrite: 0 },
        turns: 28,
        cost: cost * 0.7,
        billed: 0,
        unpriced: 0,
      },
      {
        model: 'gpt-5',
        name: 'gpt-5',
        label: 'GPT-5',
        provider: 'openai',
        account: sample[1]!.key,
        usage: { input: 80_000, output: 60_000, cacheRead: 600_000, cacheWrite: 0 },
        turns: 14,
        cost: cost * 0.3,
        billed: 0,
        unpriced: 0,
      },
    ],
    periods: [
      {
        key: bucket === 'hour' ? hourKey(now) : '2026-04-12',
        accounts: {},
        models: {
          'claude-sonnet': {
            usage: { input: 120_000, output: 90_000, cacheRead: 1_200_000, cacheWrite: 0 },
            turns: 28,
            cost: cost * 0.7,
            billed: 0,
            unpriced: 0,
          },
          'gpt-5': {
            usage: { input: 80_000, output: 60_000, cacheRead: 600_000, cacheWrite: 0 },
            turns: 14,
            cost: cost * 0.3,
            billed: 0,
            unpriced: 0,
          },
        },
      },
    ],
    projects: [],
    unpriced: [],
  })

  const sand = await startSandbox('[features]\n\n[[plugins.replay.sources]]\nid = "replay"\nmodels = ["script"]\nreplies = []\n\n[plugins.model.default]\nmodel = "replay/script"\n')
  const browser = await chromium.launch()
  let summaryCalls = 0
  let historyCalls = 0
  let changed!: () => void
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.clock.install({ time: now })
    await page.routeWebSocket(/\/ws\b/, client => {
      const server = client.connectToServer()
      changed = () => client.send(JSON.stringify({ type: 'event', name: 'usage.changed' }))
      client.onMessage(message => {
        const parsed = JSON.parse(String(message))
        if (parsed.type === 'usage.history' || parsed.type === 'usage.history.slim') {
          historyCalls++
          const result =
            parsed.type === 'usage.history.slim'
              ? encodeCompactHistory({ accounts: sample, ...steady }, 'hist-rev-1', true)
              : { accounts: sample, ...steady }
          return client.send(JSON.stringify({ type: 'result', id: parsed.id, result }))
        }
        if (parsed.type === 'usage.summary' || parsed.type === 'usage.summary.slim') {
          summaryCalls++
          const bucket = parsed.input?.bucket === 'hour' ? 'hour' : 'day'
          const payload = summaryPayload(bucket === 'hour' ? 12.5 : 84.2, bucket) as UsageSummary
          const result = parsed.type === 'usage.summary.slim' ? encodeCompactSummary(payload, `sum-${bucket}`) : payload
          return client.send(JSON.stringify({ type: 'result', id: parsed.id, result }))
        }
        server.send(message)
      })
      server.onMessage(message => client.send(message))
    })
    await page.goto(sand.url)
    await page.waitForFunction(() => window.sand?.get<Shell>({ id: 'shell' }))
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })!.open({ kind: 'usage', id: 'performance' }))
    await page.getByRole('radio', { name: 'Usage' }).hover()
    expect([summaryCalls, historyCalls]).toEqual([0, 0])
    await page.evaluate(() => window.sand.get<Shell>({ id: 'shell' })!.open({ kind: 'usage' }))
    await page.getByText('$84.20').waitFor()
    expect(summaryCalls).toBeGreaterThan(0)
    expect(historyCalls).toBeGreaterThan(0)
    expect(await page.locator('.ui-page-column .animate-pulse').count()).toBe(0)
    await page.getByText(/API value · \$0\.00 billed/).waitFor()
    await page.getByText(/90% cached/).waitFor()

    const sonnetButton = page.getByRole('button', { name: /Claude Sonnet/ })
    await sonnetButton.click()
    expect(await sonnetButton.getAttribute('aria-pressed')).toBe('true')
    await sonnetButton.click()
    expect(await sonnetButton.getAttribute('aria-pressed')).toBe('false')

    await page.getByRole('radio', { name: '24h' }).click()
    await page.getByText('$12.50').waitFor()
    expect(await page.getByRole('img', { name: 'Hourly cost by model' }).count()).toBe(1)

    const summaryBeforeSwitch = summaryCalls
    const historyBeforeSwitch = historyCalls
    await page.getByRole('radio', { name: 'Performance' }).click()
    await page.getByRole('radio', { name: 'Usage' }).click()
    await page.getByText('$12.50').waitFor()
    expect(summaryCalls).toBe(summaryBeforeSwitch)
    expect(historyCalls).toBe(historyBeforeSwitch)

    await page.getByRole('radio', { name: 'Performance' }).click()
    await page.getByText('$12.50').waitFor({ state: 'hidden' })
    changed()
    await page.clock.fastForward(61_000)
    expect([summaryCalls, historyCalls]).toEqual([summaryBeforeSwitch, historyBeforeSwitch])
    await page.getByRole('radio', { name: 'Usage' }).click()
    await page.getByText('$12.50').waitFor()
    expect([summaryCalls, historyCalls]).toEqual([summaryBeforeSwitch + 1, historyBeforeSwitch + 1])
  } finally {
    await browser.close()
    await sand.stop()
  }
}, 60_000)
