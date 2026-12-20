import { expect, test } from 'bun:test'
import { chromium, type Page } from 'playwright'
import { newChat, startSandbox } from './sandbox'

async function holdReplies(page: Page) {
  let reply = Promise.withResolvers<() => void>()
  const cleared = Promise.withResolvers<() => void>()
  const requests: string[] = []
  await page.routeWebSocket(/\/ws\b/, client => {
    const server = client.connectToServer()
    let waiting: number | undefined
    let pending = false
    client.onMessage(message => {
      const request = JSON.parse(String(message))
      if (request.type === 'thread.start' || request.type === 'thread.send') {
        requests.push(request.input.clientRequestId)
        if (requests.length === 2) return client.send(JSON.stringify({ type: 'result', id: request.id, error: 'Try later' }))
        waiting = request.id
      }
      server.send(message)
    })
    server.onMessage(message => {
      const answer = JSON.parse(String(message))
      if (answer.type === 'result' && answer.id === waiting) return reply.resolve(() => client.send(message))
      if (answer.name === 'turn.pending') {
        if (pending && !answer.payload[1].length) return cleared.resolve(() => client.send(message))
        pending = answer.payload[1].length > 0
      }
      client.send(message)
    })
  })
  return {
    requests,
    cleared: cleared.promise,
    async next() {
      const release = await reply.promise
      reply = Promise.withResolvers<() => void>()
      return release
    },
  }
}

test('a send has one bubble while its reply and the shorter pending list are in flight', async () => {
  const sand = await startSandbox([{ text: 'Ready.' }, { text: 'Reviewed.', afterMs: 5000 }, { text: 'Added.' }])
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const held = await holdReplies(page)
    await page.goto(sand.url)
    await newChat(page)
    const box = page.getByRole('textbox').first()
    const send = async (text: string) => {
      await box.fill(text)
      await box.press('Enter')
    }
    const outgoing = () => page.evaluate(() => window.sand.get<{ sending(): { id: string }[] }>({ id: 'composer' })?.sending().map(item => item.id))
    const bubble = (text: string) => page.getByText(text, { exact: true })
    const sending = bubble('Sending…')
    await send('Make an outline')
    const start = await held.next()
    expect(await outgoing()).toEqual(held.requests)
    await sending.waitFor()
    start()
    await bubble('Ready.').first().waitFor()
    expect(await page.locator('[data-part=transcript]').getByText('Make an outline', { exact: true }).count()).toBe(1)

    await send('Review the plan')
    await page.getByText(/Try later/).first().waitFor()
    expect(await box.innerText()).toBe('Review the plan')
    await box.press('Enter')
    const idle = await held.next()
    expect(held.requests[2]).toBe(held.requests[1])
    await sending.waitFor({ state: 'hidden' })
    expect(await bubble('Review the plan').count()).toBe(1)
    expect(await outgoing()).toEqual(held.requests.slice(2))
    idle()

    await send('Include a checklist')
    const busy = await held.next()
    await sending.waitFor({ state: 'hidden' })
    expect(await bubble('Include a checklist').count()).toBe(1)
    const clear = await held.cleared
    await bubble('Added.').first().waitFor()
    expect(await bubble('Include a checklist').count()).toBe(1)
    expect(await outgoing()).toEqual(held.requests.slice(3))
    clear()
    busy()
    await page.waitForFunction(() => window.sand.get<{ sending(): unknown[] }>({ id: 'composer' })?.sending().length === 0)
    expect(await bubble('Include a checklist').count()).toBe(1)
  } finally {
    await browser.close()
    await sand.stop()
  }
}, 60_000)
