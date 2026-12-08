const NAL_SLICE = 1
const NAL_IDR = 5
const NAL_SPS = 7
const NAL_PPS = 8

interface ParsedNal {
  type: number
  data: Uint8Array
}

interface FrameTarget {
  onFrame(frame: VideoFrame): void
  onError(error: Error): void
}

interface H264Decoder {
  push(bytes: Uint8Array): void
  reset(): void
  close(): void
}

const startCodeLength = (bytes: Uint8Array, offset: number) => {
  if (offset + 3 <= bytes.length && bytes[offset] === 0 && bytes[offset + 1] === 0 && bytes[offset + 2] === 1) return 3
  if (offset + 4 <= bytes.length && bytes[offset] === 0 && bytes[offset + 1] === 0 && bytes[offset + 2] === 0 && bytes[offset + 3] === 1) return 4
  return 0
}

const splitAnnexB = (bytes: Uint8Array): ParsedNal[] => {
  const starts: { pos: number; len: number }[] = []
  for (let i = 0; i < bytes.length - 2; i++) {
    const len = startCodeLength(bytes, i)
    if (len > 0) {
      starts.push({ pos: i, len })
      i += len - 1
    }
  }
  if (!starts.length) {
    if (!bytes.length) return []
    return [{ type: bytes[0]! & 0x1f, data: bytes }]
  }
  const units: ParsedNal[] = []
  for (let i = 0; i < starts.length; i++) {
    const current = starts[i]!
    const end = i + 1 < starts.length ? starts[i + 1]!.pos : bytes.length
    const bodyStart = current.pos + current.len
    if (bodyStart >= end) continue
    units.push({ type: bytes[bodyStart]! & 0x1f, data: bytes.subarray(current.pos, end) })
  }
  return units
}

const codecFromSps = (sps: Uint8Array): string => {
  const offset = startCodeLength(sps, 0)
  const profile = sps[offset + 1] ?? 0x42
  const compat = sps[offset + 2] ?? 0xe0
  const level = sps[offset + 3] ?? 0x1f
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  return `avc1.${hex(profile)}${hex(compat)}${hex(level)}`
}

const concatBytes = (parts: Uint8Array[]) => {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

const supportsWebCodecs = () =>
  typeof VideoDecoder !== 'undefined' &&
  typeof EncodedVideoChunk !== 'undefined' &&
  (typeof window === 'undefined' || window.isSecureContext !== false)

const createH264Decoder = (target: FrameTarget): H264Decoder => {
  let decoder: VideoDecoder | undefined
  let sps: Uint8Array | undefined
  let pps: Uint8Array | undefined
  let configuredCodec: string | undefined
  let sawKeyFrame = false
  let closed = false
  let timestamp = 0

  const ensureConfigured = () => {
    if (closed || !sps || !pps) return false
    const codec = codecFromSps(sps)
    if (decoder && decoder.state === 'configured' && configuredCodec === codec) return true
    if (decoder) {
      try {
        if (decoder.state !== 'closed') decoder.close()
      } catch {}
    }
    decoder = new VideoDecoder({
      output: frame => target.onFrame(frame),
      error: err => target.onError(err instanceof Error ? err : new Error(String(err))),
    })
    decoder.configure({ codec, optimizeForLatency: true })
    configuredCodec = codec
    sawKeyFrame = false
    return true
  }

  const push = (bytes: Uint8Array) => {
    if (closed || !bytes.byteLength) return
    const units = splitAnnexB(bytes)
    for (const unit of units) {
      if (unit.type === NAL_SPS) {
        sps = new Uint8Array(unit.data)
        continue
      }
      if (unit.type === NAL_PPS) {
        pps = new Uint8Array(unit.data)
        continue
      }
      if (unit.type !== NAL_IDR && unit.type !== NAL_SLICE) continue
      if (!ensureConfigured() || !decoder || decoder.state !== 'configured') continue
      const isKey = unit.type === NAL_IDR
      if (!sawKeyFrame && !isKey) continue
      const payload = isKey && sps && pps ? concatBytes([sps, pps, unit.data]) : unit.data
      timestamp += 16_667
      try {
        decoder.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp, data: payload }))
        if (isKey) sawKeyFrame = true
      } catch (err) {
        target.onError(err instanceof Error ? err : new Error(String(err)))
      }
    }
  }

  const reset = () => {
    sawKeyFrame = false
    configuredCodec = undefined
    if (decoder && decoder.state !== 'closed') {
      try {
        decoder.close()
      } catch {}
    }
    decoder = undefined
  }

  const close = () => {
    closed = true
    reset()
  }

  return { push, reset, close }
}

export {
  NAL_IDR,
  NAL_PPS,
  NAL_SLICE,
  NAL_SPS,
  codecFromSps,
  createH264Decoder,
  splitAnnexB,
  supportsWebCodecs,
  type H264Decoder,
  type ParsedNal,
}
