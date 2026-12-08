import { afterEach, describe, expect, test } from 'bun:test'
import type { ControlAction } from '../src/contract'
import type { NalUnit, ScrcpySession } from '../src/host/scrcpy'
import { createStreamProxy, type StreamProxy, type StreamSessionRequest } from '../src/host/stream'

const SPS_NAL = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e])
const PPS_NAL = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x38, 0x80])
const IDR_NAL = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21])
const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const activeProxies: StreamProxy[] = []

afterEach(async () => {
  while (activeProxies.length > 0) {
    await activeProxies.pop()!.dispose()
  }
})

const createTestHarness = (frameCacheMs = 250) => {
  const receivedControls: ControlAction[] = []
  let emitNal: ((nal: NalUnit) => void) | undefined
  let captureCount = 0

  const proxy = createStreamProxy({
    hostHttp: {
      scope: () => 'local',
      addresses: () => ['127.0.0.1'],
    },
    frameCacheMs,
    captureFrame: async () => {
      captureCount++
      return FAKE_PNG
    },
    openSession: async (request: StreamSessionRequest): Promise<ScrcpySession> => {
      emitNal = request.onNal
      return {
        serial: request.serial,
        width: 1080,
        height: 2400,
        configNals: () => [SPS_NAL, PPS_NAL],
        sendControl: async action => {
          receivedControls.push(action)
          return { ok: true }
        },
        stop: async () => {
          request.onClose()
        },
      }
    },
  })
  activeProxies.push(proxy)

  return {
    proxy,
    receivedControls,
    emit: (data: Uint8Array) => emitNal?.({ data, type: 5, isKeyFrame: true, isConfig: false }),
    captures: () => captureCount,
  }
}

describe('createStreamProxy', () => {
  test('enforces device-bound ticket auth on /frame and caches PNG captures', async () => {
    const { proxy, captures } = createTestHarness(250)
    const session = await proxy.start('emulator-5554', 'device-a')
    const frameUrl = session.frameUrls[0]!

    const first = await fetch(frameUrl)
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toBe('image/png')
    expect(first.headers.get('access-control-allow-origin')).toBe('*')
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(FAKE_PNG)
    expect(captures()).toBe(1)

    const second = await fetch(frameUrl)
    expect(second.status).toBe(200)
    expect(captures()).toBe(1)

    const badTicket = new URL(frameUrl)
    badTicket.searchParams.set('ticket', 'wrong-ticket')
    expect((await fetch(badTicket)).status).toBe(401)

    const wrongSerial = new URL(frameUrl)
    wrongSerial.searchParams.set('serial', 'emulator-5556')
    expect((await fetch(wrongSerial)).status).toBe(401)

    proxy.revokeDevice('device-a')
    expect((await fetch(frameUrl)).status).toBe(401)
  })

  test('streams meta, SPS/PPS replay, live NALs, control messages, and closes on revoke', async () => {
    const { proxy, receivedControls, emit } = createTestHarness()
    const session = await proxy.start('emulator-5554', 'device-b')
    const wsUrl = session.wsUrls[0]!

    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'

    const messages: Array<string | Uint8Array> = []
    let notifyMessage: (() => void) | undefined
    const waitForCount = async (count: number) => {
      const deadline = Date.now() + 3_000
      while (messages.length < count && Date.now() < deadline) {
        await new Promise<void>(resolve => {
          notifyMessage = resolve
          setTimeout(resolve, 50)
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
      notifyMessage?.()
    })

    await waitForCount(3)
    expect(JSON.parse(messages[0] as string)).toEqual({
      type: 'meta',
      width: 1080,
      height: 2400,
      codec: 'h264',
    })
    expect(messages[1]).toEqual(SPS_NAL)
    expect(messages[2]).toEqual(PPS_NAL)

    emit(IDR_NAL)
    await waitForCount(4)
    expect(messages[3]).toEqual(IDR_NAL)

    const tapAction: ControlAction = { type: 'tap', x: 300, y: 600, width: 1080, height: 2400 }
    ws.send(JSON.stringify(tapAction))
    const controlDeadline = Date.now() + 2_000
    while (receivedControls.length < 1 && Date.now() < controlDeadline) {
      await Bun.sleep(15)
    }
    expect(receivedControls).toEqual([tapAction])

    proxy.revokeDevice('device-b')
    const closeCode = await closed
    expect(closeCode).toBe(4001)
  })
})
