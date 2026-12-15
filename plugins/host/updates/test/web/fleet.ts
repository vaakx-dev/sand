import { startSandbox } from '@sand/harness/sandbox'
import type { Settings } from '@sand/settings/contract'
import { expect, test } from 'bun:test'
import { chromium } from 'playwright'
import type { UpdateState } from '../../src/contract'

const offer = (id: string, commit: string, time: number): UpdateState => ({
  installed: true,
  channel: 'dev',
  current: { id: 'aaa1111', time: 1 },
  latest: { channel: 'dev', tag: 'dev', name: `Dev ${commit}`, build: { id, commit, time }, publishedAt: time, notesUrl: 'https://example.org/dev' },
  available: true,
  later: false,
  checking: false,
  phase: 'idle',
  notices: [],
})

test('a moving release returns to confirmation and sends the replacement build ID only after approval', async () => {
  const sand = await startSandbox('[features]\n\n[[plugins.replay.sources]]\nid = "replay"\nmodels = ["script"]\nreplies = []\n')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
    let state = offer('bbb2222', 'feed123', 2)
    const builds: string[] = []
    await page.routeWebSocket(/\/ws\b/, client => {
      const server = client.connectToServer()
      client.onMessage(message => {
        const { type, id, input } = JSON.parse(String(message))
        if (type === 'updates.apply') {
          builds.push(input.build)
          if (builds.length === 1) {
            state = offer('ccc3333', 'beef456', 3)
            return client.send(JSON.stringify({ type: 'result', id, error: 'The requested build has been replaced' }))
          }
          state = { ...state, current: state.latest?.build, available: false }
        } else if (type !== 'updates.check' && type !== 'updates.state') return server.send(message)
        client.send(JSON.stringify({ type: 'result', id, result: state }))
      })
    })
    await page.goto(sand.url)
    await page.waitForFunction(() => window.sand?.get({ id: 'deferredExtensions' }))
    await page.evaluate(() => window.sand.get<{ load(): Promise<void> }>({ id: 'deferredExtensions' })?.load())
    await page.waitForFunction(() => window.sand.get<Settings>({ id: 'settings' })?.pages().some(page => page.id === 'updates'))
    await page.evaluate(() => window.sand.get<Settings>({ id: 'settings' })!.open('updates'))
    await page.getByText('Check now', { exact: true }).click()
    const update = page.getByText('Update 1 PC', { exact: true })
    await update.first().click()
    await page.getByText('Update to Dev feed123').waitFor()
    await update.last().click()
    await page.getByText('Update to Dev beef456').waitFor()
    expect(builds).toEqual(['bbb2222'])
    await update.last().click()
    await page.getByText('Updated to Dev beef456').waitFor()
    expect(builds).toEqual(['bbb2222', 'ccc3333'])
  } finally {
    await browser.close()
    await sand.stop()
  }
}, 60_000)
