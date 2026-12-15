import { createStream, shouldUseWebSocket } from '@sand/device-screen/stream'
import type { Wire } from '@sand/devices-contract'
import { iosControl, iosStreamStart, iosStreamStop, type IosControlAction, type IosStreamSession } from '../contract'

export const createStreamController = (wire: Wire) =>
  createStream<IosStreamSession, IosControlAction>({
    platform: 'iOS',
    deviceName: 'iOS Simulator',
    initialSize: { width: 393, height: 852 },
    start: (udid, device) => wire.call(iosStreamStart, { udid }, device),
    stop: (udid, device) => wire.call(iosStreamStop, { udid }, device),
    control: (udid, action, device) => wire.call(iosControl, { udid, action }, device),
    socketMode: 'ws',
    useSocket: shouldUseWebSocket,
    decode(session, output) {
      let codec = session.codec
      return {
        codec(next) {
          if (next === 'jpeg' || next === 'png') codec = next
        },
        push: data => output.image(new Blob([data], { type: `image/${codec}` })),
      }
    },
  })

export type StreamController = ReturnType<typeof createStreamController>
