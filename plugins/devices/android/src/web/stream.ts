import { createStream, shouldUseWebSocket } from '@sand/device-screen/stream'
import type { Wire } from '@sand/devices-contract'
import { androidControl, androidStreamStart, androidStreamStop, type ControlAction, type StreamSession } from '../contract'
import { createH264Decoder, supportsWebCodecs } from './h264'

export const shouldUseWebCodecs = (session: StreamSession, protocol: string, available = supportsWebCodecs()) =>
  available && shouldUseWebSocket(session, protocol)

interface StreamTarget {
  onVideoFrame(frame: VideoFrame): void
}

export const createStreamController = (wire: Wire, target: StreamTarget) =>
  createStream<StreamSession, ControlAction>({
    platform: 'Android',
    deviceName: 'Android device',
    initialSize: { width: 1080, height: 2400 },
    start: (serial, device) => wire.call(androidStreamStart, { serial }, device),
    stop: (serial, device) => wire.call(androidStreamStop, { serial }, device),
    control: (serial, action, device) => wire.call(androidControl, { serial, action }, device),
    socketMode: 'h264',
    useSocket: shouldUseWebCodecs,
    decode(_, output) {
      const decoder = createH264Decoder({
        onError: output.fallback,
        onFrame(frame) {
          if (!output.active()) {
            frame.close()
            return
          }
          const { displayWidth: width, displayHeight: height } = frame
          if (width > 0 && height > 0) output.resize({ width, height })
          target.onVideoFrame(frame)
        },
      })
      return { push: data => decoder.push(new Uint8Array(data)), close: () => decoder.close() }
    },
  })

export type StreamController = ReturnType<typeof createStreamController>
