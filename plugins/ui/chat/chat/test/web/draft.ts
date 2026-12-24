import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright'
import { startSandbox } from './sandbox'

const LAYOUT_DELAY_MS = 200

const slowLayout = `(() => {
  const Native = window.ResizeObserver
  window.ResizeObserver = class extends Native {
    constructor(callback) {
      super((entries, observer) => (document.body.dataset.slow ? void setTimeout(() => callback(entries, observer), ${LAYOUT_DELAY_MS}) : callback(entries, observer)))
    }
  }
})()`

let sand: Awaited<ReturnType<typeof startSandbox>>
let browser: Browser

beforeAll(async () => {
  sand = await startSandbox([{ text: 'Ready.' }, { text: 'Done.' }], { features: ['voice'] })
  browser = await chromium.launch()
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await sand?.stop()
})

test('what is typed right after New thread stays in the new thread, however late the page lays out', async () => {
  const page = await browser.newPage()
  await page.addInitScript(slowLayout)
  await page.goto(sand.url)
  await page.waitForURL(/view=draft/)
  await page.evaluate(() => (document.body.dataset.slow = 'yes'))
  await page.getByRole('button', { name: 'New thread' }).first().click()
  await page.getByRole('textbox').first().fill('hello')
  await page.waitForTimeout(LAYOUT_DELAY_MS * 2)
  expect(await page.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('false')
  await page.close()
}, 60_000)

async function delayDraftUntilSend(page: Page) {
  const reading = Promise.withResolvers<void>()
  const sent = Promise.withResolvers<void>()
  await page.routeWebSocket(/\/ws\b/, client => {
    const server = client.connectToServer()
    let read: number | undefined
    client.onMessage(message => {
      const request = JSON.parse(String(message)) as { type: string; id: number }
      if (request.type === 'drafts.read') read = request.id
      if (request.type === 'thread.send') sent.resolve()
      server.send(message)
    })
    server.onMessage(message => {
      const answer = JSON.parse(String(message)) as { type: string; id?: number }
      if (answer.type !== 'result' || answer.id !== read) return client.send(message)
      reading.resolve()
      void sent.promise.then(() => client.send(message))
    })
  })
  return reading
}

test('a late draft read cannot bring back the first word after Send', async () => {
  const phone = { width: 390, height: 844 }
  const page = await browser.newPage({ viewport: phone, isMobile: true, hasTouch: true })
  const reading = await delayDraftUntilSend(page)
  await page.clock.install()
  await page.goto(await sand.pairedUrl())
  await page.waitForURL(/view=draft/)
  await page.locator('[data-voice]').waitFor({ state: 'visible' })
  const box = page.getByRole('textbox', { name: 'Message' }).first()
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await box.fill('begin')
  await send.tap()
  await page.getByText('Ready.').first().waitFor()
  await box.fill('whatever')
  await page.clock.fastForward(500)
  await page.setViewportSize({ width: phone.height, height: phone.width })
  await reading.promise
  await page.setViewportSize(phone)
  await box.fill('whatever comes next')
  await send.tap()
  await page.getByText('Done.').first().waitFor()
  expect(await box.innerText()).not.toContain('whatever')
  await page.close()
}, 60_000)

async function voicePage(holdFirst = false, native = false) {
  const page = await browser.newPage({ hasTouch: true })
  if (native) await page.route('https://pc.test/**', async route => {
    const url = new URL(route.request().url())
    return route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, sand.url).href }) })
  })
  await page.addInitScript(native => {
    if (native) {
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
      const port = Object.assign(new EventTarget(), {
        postMessage(message: string) {
          const { kind, id } = JSON.parse(message)
          const reply = (kind: string, pcm?: string) => port.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ kind, id, pcm }) }))
          if (kind === 'voice-start') {
            reply('voice-ready')
            for (let i = 0; i < 4; i++) reply('voice-frame', btoa('\x00\x80\xff\x7f'.repeat(1024)))
          }
          if (kind === 'voice-stop') {
            reply('voice-frame', 'AQA=')
            reply('voice-stopped')
          }
        },
      })
      window.WebSocket = class extends WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(String(url).replace('wss://pc.test', `ws://${location.host}`), protocols)
        }
      }
      Object.assign(window, { sandApp: port, sandAppStart: { routes: ['https://pc.test'], voice: true } })
      return
    }
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext()
      const output = context.createMediaStreamDestination()
      const tone = context.createOscillator()
      tone.connect(output)
      tone.start()
      return output.stream
    }
  }, native)
  const writes: string[] = []
  const audio: string[][] = []
  const waiting = Promise.withResolvers<void>()
  const learned = Promise.withResolvers<{ source: string; term: string }>()
  let chunks = 0
  await page.routeWebSocket(/\/ws\b/, client => {
    const server = client.connectToServer()
    server.onMessage(message => {
      const frame = JSON.parse(String(message))
      const voice = frame.result?.shared?.voice
      if (voice) {
        voice.destination = 'local'
        voice.local = { status: 'ready' }
      }
      client.send(JSON.stringify(frame))
    })
    client.onMessage(message => {
      const { type, id, input } = JSON.parse(String(message))
      if (type === 'drafts.write') writes.push(input.draft?.text)
      if (type === 'voice.dictionary' && input.action === 'learn') learned.resolve(input)
      if (!type.startsWith('voice.stream.')) return server.send(message)
      if (type === 'voice.stream.start') audio.push([])
      if (type === 'voice.stream.finish' && holdFirst && audio.length === 1) return waiting.resolve()
      if (type === 'voice.stream.chunk') {
        audio.at(-1)!.push(input.pcm)
        const payload = { id: input.id, index: 0, committed: false, text: 'Tentative ' + ++chunks }
        client.send(JSON.stringify({ type: 'event', name: 'voice.stream.partial', payload }))
      }
      client.send(JSON.stringify({ type: 'result', id, result: type === 'voice.stream.finish' ? ['Final words.'] : undefined }))
    })
  })
  await page.goto(await sand.pairedUrl())
  await page.waitForURL(/view=draft/)
  page.setDefaultTimeout(8000)
  const mic = page.locator('[data-voice=ready]')
  const box = page.getByRole('textbox', { name: 'Message' }).first()
  return { page, mic, box, writes, audio, waiting: waiting.promise, learned: learned.promise }
}

const pcmBytes = (chunks: string[]) => Buffer.concat(chunks.map(chunk => Buffer.from(chunk, 'base64')))

test('the Android mic streams exact PCM and restores the drained tail from IndexedDB after reload', async () => {
  const { page, mic, box, audio, waiting } = await voicePage(true, true)
  await mic.tap()
  await box.getByText(/Tentative/).waitFor()
  await page.locator('[data-voice=recording]').tap()
  await waiting
  expect(audio[0]).toEqual([btoa('\x00\x80\xff\x7f'.repeat(4096)), 'AQA='])
  await page.reload()
  await page.getByText('Retry', { exact: true }).tap()
  await mic.waitFor()
  expect(pcmBytes(audio[1]!)).toEqual(pcmBytes(audio[0]!))
  expect(await box.innerText()).toBe('Final words.')
  await page.close()
}, 60_000)

test('reload during finalization retries the original audio once and the whole dictation is undoable', async () => {
  const { page, mic, box, audio, waiting, learned } = await voicePage(true)
  await mic.tap()
  await box.getByText(/Tentative/).waitFor()
  await page.locator('[data-voice=recording]').tap()
  await waiting
  await page.reload()
  await page.getByText('Retry', { exact: true }).tap()
  await mic.waitFor()
  expect(pcmBytes(audio[1]!)).toEqual(pcmBytes(audio[0]!))
  expect(await box.innerText()).toBe('Final words.')
  await box.focus()
  await page.keyboard.press('Control+z')
  expect(await box.innerText()).not.toMatch(/Final|Tentative/)
  await page.keyboard.press('Control+y')
  expect(await box.innerText()).toBe('Final words.')
  await box.fill('Final Words.')
  await page.getByRole('button', { name: 'Send', exact: true }).tap()
  expect(await learned).toMatchObject({ source: 'words', term: 'Words' })
  await page.reload()
  await mic.waitFor()
  await page.close()
}, 60_000)

test('a tap toggles dictation, a hold ends on release, and tentative words stay out of draft writes', async () => {
  const { page, mic, box, writes } = await voicePage()
  await page.evaluate(() => {
    Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
    AudioContext.prototype.createScriptProcessor = () => { throw new Error('The audio worklet failed to load') }
  })
  await mic.tap()
  await box.getByText(/Tentative [4-9]/).waitFor()
  expect(writes).toEqual([])
  await page.locator('[data-voice=recording]').tap()
  await mic.waitFor()
  await page.waitForTimeout(500)
  expect(writes).toEqual(['Final words.'])
  await mic.hover()
  await page.mouse.down()
  await page.locator('[data-voice=recording]').waitFor()
  await page.waitForTimeout(400)
  await page.mouse.up()
  await mic.waitFor()
  expect(await box.innerText()).toBe('Final words. Final words.')

  const touch = await page.context().newCDPSession(page)
  const bounds = await mic.boundingBox()
  if (!bounds) throw new Error('The microphone is not visible')
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await box.getByText(/Tentative/).waitFor()
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  await page.locator('[data-voice=recording]').tap()
  await mic.waitFor()
  expect(await box.innerText()).toBe('Final words. Final words. Final words.')
  await page.close()
}, 60_000)
