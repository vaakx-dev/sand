import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { startSandbox } from './sandbox'

const turns = 48
const bots = ['Orchard', 'Harbor']
const threads = ['Library', 'Garden']
const code = Array.from({ length: 24 }, (_, index) => `const sample${index} = ${index}`).join('\n')
const reply = `\`\`\`ts\n${code}\n\`\`\`\n\n`
const seed = {
  imports: `import { agents } from '@sand/agents/contract'
import { sessions } from '@sand/chats/contract'`,
  inject: 'agents, sessions',
  body: `for (const [role, names] of Object.entries(${JSON.stringify({ bot: bots, thread: threads })})) {
      for (const name of names) {
        const agent = ctx.agents.create({ role, name })
        const chat = ctx.sessions.require(agent.id)
        for (let turn = 1; turn <= ${turns}; turn++) {
          chat.append('message', { role: 'user', content: [{ type: 'text', text: 'Inspect sample ' + turn }] })
          chat.append('message', { role: 'assistant', content: [{ type: 'text', text: ${JSON.stringify(reply)} + name + ' complete ' + turn }] })
        }
      }
    }
    return {}`,
}

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser
let state: string

beforeAll(async () => {
  sand = await startSandbox(seed)
  browser = await chromium.launch()
  await using pairing = await browser.newPage()
  await pairing.goto(sand.url)
  await pairing.getByRole('button', { name: 'New thread' }).first().waitFor({ state: 'attached' })
  state = JSON.stringify(await pairing.context().storageState())
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

async function distance(chat: Locator) {
  return chat.evaluate(async node => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    return node.scrollHeight - node.clientHeight - node.scrollTop
  })
}

async function open(page: Page, name: string) {
  const sidebar = page.getByRole('button', { name: 'Show the sidebar' }).first()
  if (await sidebar.isVisible()) await sidebar.click()
  await page.locator('nav[aria-label="Sidebar"]').getByText(name, { exact: true }).click()
  const chat = page.locator('[data-part="transcript"]:visible')
  await chat.getByText(`${name} complete ${turns}`, { exact: true }).waitFor({ state: 'attached' })
  expect(await distance(chat)).toBeLessThanOrEqual(2)
  return chat
}

async function growReply(chat: Locator) {
  await chat.locator('[data-part="agent-message"]').last().evaluate(node => {
    const image = document.createElement('img')
    image.style.display = 'block'
    node.append(image)
    image.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="1800"/>'
    return image.decode()
  })
}

for (const [name, viewport] of [
  ['desktop', { width: 1080, height: 760 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`switching bots and threads on ${name} follows the latest reply, even after reading history`, async () => {
    const mobile = name === 'phone'
    await using context = await browser.newContext({ storageState: JSON.parse(state), viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' })
    const page = await context.newPage()
    await page.goto(new URL(sand.url).origin)
    await page.getByRole('button', { name: mobile ? 'Show the sidebar' : 'New thread' }).first().waitFor()
    for (const pair of [bots, threads]) {
      for (const chatName of [...pair, ...pair]) {
        const chat = await open(page, chatName)
        await growReply(chat)
        expect(await distance(chat)).toBeLessThanOrEqual(2)
        await chat.hover()
        await page.mouse.wheel(0, -1100)
        await page.getByRole('button', { name: 'Jump to latest' }).waitFor()
        await growReply(chat)
        expect(await distance(chat)).toBeGreaterThan(1100)
      }
    }
  }, 60_000)
}
