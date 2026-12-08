import { afterEach, describe, expect, test } from 'bun:test'
import type { IosControlAction } from '../src/contract'
import { createIosStreamProxy, readImageSize, type IosStreamProxy } from '../src/host/stream'

const makeFakePng = (width: number, height: number, marker: number) => {
  const bytes = new Uint8Array(25)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  bytes[24] = marker
  return bytes
}

const FRAME_A = makeFakePng(393, 852, 1)
const FRAME_B = makeFakePng(393, 852, 2)

const activeProxies: IosStreamProxy[] = []

afterEach(async () => {
  while (activeProxies.length > 0) {
    await activeProxies.pop()!.dispose()
  }
})

const createTestHarness = (frameCacheMs = 200) => {
  const receivedControls: Array<{ udid: string; action: IosControlAction }> = []
  let currentFrame: Uint8Array = FRAME_A
  let captureCount = 0

  const proxy = createIosStreamProxy({
    hostHttp: {
      scope: () => 'local',
      addresses: () => ['127.0.0.1'],
    },
    frameCacheMs,
    screenSize: async () => ({ width: 393, height: 852 }),
    captureFrame: async () => {
      captureCount++
      return currentFrame
    },
    controlHandler: async (udid, action) => {
      receivedControls.push({ udid, action })
      return { ok: true }
    },
  })
  activeProxies.push(proxy)

  return {
    proxy,
    receivedControls,
    setFrame: (bytes: Uint8Array) => {
      currentFrame = bytes
    },
    captures: () => captureCount,
  }
}

describe('readImageSize', () => {
  test('reads dimensions from PNG IHDR header', () => {
    expect(readImageSize(FRAME_A)).toEqual({ width: 393, height: 852 })
    expect(readImageSize(new Uint8Array([1, 2, 3]))).toBeUndefined()
  })
})

describe('createIosStreamProxy', () => {
  test('enforces device-bound ticket auth on /frame, returns CORS headers, and caches captures', async () => {
    const { proxy, captures } = createTestHarness(200)
    const session = await proxy.start('SIM-UDID-1', 'device-a', { format: 'png' })
    const frameUrl = session.frameUrls[0]!

    const first = await fetch(frameUrl)
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toBe('image/png')
    expect(first.headers.get('access-control-allow-origin')).toBe('*')
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(FRAME_A)
    expect(captures()).toBe(1)

    const second = await fetch(frameUrl)
    expect(second.status).toBe(200)
    expect(captures()).toBe(1)

    const preflight = await fetch(frameUrl, { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')

    const badTicket = new URL(frameUrl)
    badTicket.searchParams.set('ticket', 'wrong-ticket')
    expect((await fetch(badTicket)).status).toBe(401)

    const wrongUdid = new URL(frameUrl)
    wrongUdid.searchParams.set('udid', 'SIM-UDID-OTHER')
    expect((await fetch(wrongUdid)).status).toBe(401)

    proxy.revokeDevice('device-a')
    expect((await fetch(frameUrl)).status).toBe(401)
  })

  test('streams meta, deduplicates identical frames, pushes changed frames, forwards controls, and closes 4001 on revoke', async () => {
    const { proxy, receivedControls, setFrame, captures } = createTestHarness()
    const session = await proxy.start('SIM-UDID-2', 'device-b', { maxFps: 30, format: 'png' })
    const wsUrl = session.wsUrls[0]!

    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'

    const messages: Array<string | Uint8Array> = []
    let notify: (() => void) | undefined
    const waitForCount = async (count: number) => {
      const deadline = Date.now() + 3_000
      while (messages.length < count && Date.now() < deadline) {
        await new Promise<void>(resolve => {
          notify = resolve
          setTimeout(resolve, 25)
        })
      }
      expect(messages.length).toBeGreaterThanOrEqual(count)
    }

    const closed = new Promise<number>(resolve => {
      ws.addEventListener('close', event => resolve(event.code))
    })

    ws.addEventListener('message', event => {
      if (typeof event.data === 'string') messages.push(event.data)
      else messages.push(new Uint8Array(event.data as ArrayBuffer))
      notify?.()
    })

    await waitForCount(2)
    expect(JSON.parse(messages[0] as string)).toEqual({
      type: 'meta',
      width: 393,
      height: 852,
      codec: 'png',
    })
    expect(messages[1]).toEqual(FRAME_A)

    const beforeIdleWait = captures()
    await Bun.sleep(120)
    expect(captures()).toBeGreaterThan(beforeIdleWait)
    expect(messages).toHaveLength(2)

    setFrame(FRAME_B)
    await waitForCount(3)
    expect(messages[2]).toEqual(FRAME_B)

    const tapAction: IosControlAction = { type: 'tap', x: 120, y: 340, width: 393, height: 852 }
    ws.send(JSON.stringify(tapAction))
    const controlDeadline = Date.now() + 2_000
    while (receivedControls.length < 1 && Date.now() < controlDeadline) {
      await Bun.sleep(15)
    }
    expect(receivedControls).toEqual([{ udid: 'SIM-UDID-2', action: tapAction }])

    proxy.revokeDevice('device-b')
    expect(await closed).toBe(4001)
  })
})
