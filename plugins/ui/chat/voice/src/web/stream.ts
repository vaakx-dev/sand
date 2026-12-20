import type { Wire } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import { chunkSamples } from '../audio'
import { type PartialText, voiceCancel, voiceChunk, voiceFinish, voicePartial, voiceStart } from '../contract'

interface Options {
  thread?: string
  replay?: boolean
  destination: 'local' | 'cloud'
  signal: AbortSignal
  partial(result: PartialText): void
  failed(reason: string): void
  interrupt(reason: string): void
}

const BASE64_BLOCK = 4096

function encode(bytes: Uint8Array) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64()
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += BASE64_BLOCK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BASE64_BLOCK))
  }
  return btoa(binary)
}

function stream(wire: Pick<Wire, 'call' | 'on'>) {
  return ({ thread, replay, destination, signal, partial, failed, interrupt }: Options) => {
    const id = crypto.randomUUID()
    const buffer = new Int16Array(chunkSamples)
    let used = 0
    let chunks = 0
    let queued = 0
    let complete = false
    let failure: Error | undefined
    const off = wire.on(voicePartial, result => {
      if (result.id === id && !signal.aborted) partial(result)
    })
    signal.addEventListener('abort', () => {
      off()
      if (!complete) void wire.call(voiceCancel, { id }).catch(() => undefined)
    }, { once: true })

    function fail(error: unknown) {
      if (failure || signal.aborted) return
      failure = new Error(errorMessage(error))
      failed(failure.message)
    }

    let pending = wire.call(voiceStart, { id, destination, thread, replay }).catch(fail)

    function flush() {
      if (!used) return
      const bytes = new Uint8Array(buffer.buffer, 0, used * 2)
      const pcm = encode(bytes)
      const index = chunks++
      used = 0
      queued++
      if (queued === 12) interrupt('Dictation paused because the connection fell behind.')
      pending = pending.then(async () => {
        if (signal.aborted || failure) return
        const reason = await wire.call(voiceChunk, { id, index, pcm })
        queued--
        if (reason) interrupt(reason)
      }).catch(fail)
    }

    function append(samples: Float32Array) {
      for (const value of samples) {
        buffer[used++] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)))
        if (used === buffer.length) flush()
      }
      if (replay) return pending.then(() => { if (failure) throw failure })
    }

    async function finish() {
      flush()
      await pending
      signal.throwIfAborted()
      if (failure) throw failure
      const results = await wire.call(voiceFinish, { id, chunks }, undefined, { timeout: 180_000 })
      complete = true
      off()
      return results
    }

    return { append, finish }
  }
}

export { stream }
