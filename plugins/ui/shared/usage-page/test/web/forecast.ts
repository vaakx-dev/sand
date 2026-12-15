import { startSandbox } from '@sand/harness/sandbox'
import type { Shell } from '@sand/ui-shell/contract'
import { expect, test } from 'bun:test'
import { chromium } from 'playwright'
import { day, hourKey } from '@sand/usage/contract'
import { accounts as sample, history as steady, now } from '../forecast-fixture'

test('mixed pricing keeps both forecast paths and phone rows fit even with large text', async () => {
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
      const summaries = new Set<number>()
      client.onMessage(message => {
        const { type, id } = JSON.parse(String(message))
        if (type === 'usage.history') return client.send(JSON.stringify({ type: 'result', id, result: { accounts, ...history } }))
        if (type === 'usage.summary') summaries.add(id)
        server.send(message)
      })
      server.onMessage(message => {
        const reply = JSON.parse(String(message))
        if (reply.type !== 'result' || !summaries.delete(reply.id)) return client.send(message)
        reply.result.accounts = accounts
        client.send(JSON.stringify(reply))
      })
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
    expect(await section.locator('path[stroke-width]:not([stroke-dasharray])').count()).toBe(3)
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
