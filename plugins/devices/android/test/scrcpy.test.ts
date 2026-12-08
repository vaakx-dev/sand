import { describe, expect, test } from 'bun:test'
import {
  ANDROID_KEYCODES,
  createNalSplitter,
  detectInputSecurityError,
  encodeControlMessage,
  type NalUnit,
} from '../src/host/scrcpy'

describe('createNalSplitter', () => {
  test('splits fragmented Annex-B chunks, caches SPS/PPS, and detects IDR keyframes', () => {
    const received: NalUnit[] = []
    const splitter = createNalSplitter(nal => received.push(nal))

    const sps = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e])
    const pps = new Uint8Array([0x00, 0x00, 0x01, 0x68, 0xce, 0x38, 0x80])
    const idr = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21])
    const slice = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x24])

    const stream = new Uint8Array(sps.length + pps.length + idr.length + slice.length)
    let offset = 0
    for (const part of [sps, pps, idr, slice]) {
      stream.set(part, offset)
      offset += part.length
    }

    for (let i = 0; i < stream.length; i += 2) {
      splitter.push(stream.subarray(i, Math.min(i + 2, stream.length)))
    }
    splitter.flush()

    expect(received.length).toBe(4)
    expect(received[0]).toEqual({ data: sps, type: 7, isConfig: true, isKeyFrame: false })
    expect(received[1]).toEqual({ data: pps, type: 8, isConfig: true, isKeyFrame: false })
    expect(received[2]).toEqual({ data: idr, type: 5, isConfig: false, isKeyFrame: true })
    expect(received[3]).toEqual({ data: slice, type: 1, isConfig: false, isKeyFrame: false })

    const configs = splitter.configNals()
    expect(configs).toEqual([sps, pps])
  })
})

describe('encodeControlMessage', () => {
  test('encodes tap as touch down and up pair with coordinates and screen dimensions', () => {
    const messages = encodeControlMessage({ type: 'tap', x: 540, y: 1200, width: 1080, height: 2400 })
    expect(messages.length).toBe(2)

    const down = new DataView(messages[0]!.buffer)
    expect(messages[0]!.byteLength).toBe(32)
    expect(down.getUint8(0)).toBe(2)
    expect(down.getUint8(1)).toBe(0)
    expect(down.getInt32(10, false)).toBe(540)
    expect(down.getInt32(14, false)).toBe(1200)
    expect(down.getUint16(18, false)).toBe(1080)
    expect(down.getUint16(20, false)).toBe(2400)
    expect(down.getUint16(22, false)).toBe(0xffff)

    const up = new DataView(messages[1]!.buffer)
    expect(up.getUint8(0)).toBe(2)
    expect(up.getUint8(1)).toBe(1)
    expect(up.getUint16(22, false)).toBe(0)
  })

  test('encodes swipe as down, intermediate moves, and up', () => {
    const messages = encodeControlMessage({
      type: 'swipe',
      x1: 100,
      y1: 1000,
      x2: 100,
      y2: 200,
      width: 1080,
      height: 2400,
    })
    expect(messages.length).toBe(7)
    expect(new DataView(messages[0]!.buffer).getUint8(1)).toBe(0)
    expect(new DataView(messages[3]!.buffer).getUint8(1)).toBe(2)
    expect(new DataView(messages[6]!.buffer).getUint8(1)).toBe(1)
    expect(new DataView(messages[6]!.buffer).getInt32(14, false)).toBe(200)
  })

  test('encodes scroll, text, keys, and rotate', () => {
    const [scrollMsg] = encodeControlMessage({ type: 'scroll', x: 200, y: 400, width: 1080, height: 2400, dx: 0.5, dy: -1.5 })
    const scrollView = new DataView(scrollMsg!.buffer)
    expect(scrollMsg!.byteLength).toBe(21)
    expect(scrollView.getUint8(0)).toBe(3)
    expect(scrollView.getInt16(13, false)).toBe(Math.round(0.5 * 0x7fff))
    expect(scrollView.getInt16(15, false)).toBe(-0x7fff)

    const [textMsg] = encodeControlMessage({ type: 'text', text: 'hello' })
    const textView = new DataView(textMsg!.buffer)
    expect(textView.getUint8(0)).toBe(1)
    expect(textView.getUint32(1, false)).toBe(5)
    expect(new TextDecoder().decode(textMsg!.subarray(5))).toBe('hello')

    const keyMsgs = encodeControlMessage({ type: 'key', key: 'back' })
    expect(keyMsgs.length).toBe(2)
    expect(new DataView(keyMsgs[0]!.buffer).getUint32(2, false)).toBe(ANDROID_KEYCODES.back)
    expect(new DataView(keyMsgs[1]!.buffer).getUint8(1)).toBe(1)

    const rotateMsgs = encodeControlMessage({ type: 'key', key: 'rotate' })
    expect(rotateMsgs).toEqual([new Uint8Array([11])])
  })
})

describe('detectInputSecurityError', () => {
  test('detects OEM INJECT_EVENTS SecurityException and ignores normal logs', () => {
    const miuiErr =
      'java.lang.SecurityException: Injecting input events requires the caller to hold INJECT_EVENTS permission'
    const guidance = detectInputSecurityError(miuiErr)
    expect(guidance).toContain('USB debugging (Security settings)')
    expect(detectInputSecurityError('INFO: Device connected successfully')).toBeUndefined()
  })
})
