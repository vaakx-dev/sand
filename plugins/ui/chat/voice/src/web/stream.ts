import type { Wire } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import { chunkSamples, maxChunkSamples } from '../audio'
import { type PartialText, voiceCancel, voiceChunk, voiceFinish, voicePartial, voiceStart } from '../contract'

interface Options {
  thread?: string
  replay?: boolean
  destination: 'local' | 'cloud'
  signal: AbortSignal
  partial(result: PartialText): void
  failed(reason: string): void
  interrupt(reason: string): void
  progress?(): void
}

const BASE64_BLOCK = 4096
const LIVE_CHUNK_TIMEOUT_MS = 60_000
const REPLAY_CHUNK_TIMEOUT_MS = 180_000

function encode(bytes: Uint8Array) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64()
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += BASE64_BLOCK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BASE64_BLOCK))
  }
  return btoa(binary)
}

function dequeueBatch(queue: Int16Array[]) {
  const first = queue[0]!
  if (queue.length === 1 || first.length >= maxChunkSamples) return queue.shift()!
  let total = 0
  let count = 0
  while (count < queue.length && total + queue[count]!.length <= maxChunkSamples) {
    total += queue[count]!.length
    count++
  }
  if (count === 1) return queue.shift()!
  const batch = new Int16Array(total)
  let offset = 0
  for (let index = 0; index < count; index++) {
    const part = queue.shift()!
    batch.set(part, offset)
    offset += part.length
  }
  return batch
}

function stream(wire: Pick<Wire, 'call' | 'on'>) {
  return ({ thread, replay, destination, signal, partial, failed, interrupt, progress }: Options) => {
    const id = crypto.randomUUID()
    const buffer = new Int16Array(chunkSamples)
    const outgoing: Int16Array[] = []
    let used = 0
    let chunks = 0
    let complete = false
    let failure: Error | undefined
    let draining: Promise<void> | undefined
    const off = wire.on(voicePartial, result => {
      if (result.id === id && !signal.aborted) {
        progress?.()
        partial(result)
      }
    })
    signal.addEventListener('abort', () => {
      off()
      outgoing.length = 0
      if (!complete) void wire.call(voiceCancel, { id }).catch(() => undefined)
    }, { once: true })

    function fail(error: unknown) {
      if (failure || signal.aborted) return
      failure = new Error(errorMessage(error))
      outgoing.length = 0
      failed(failure.message)
    }

    const started = wire.call(voiceStart, { id, destination, thread, replay }).catch(fail)

    function pump() {
      if (draining || signal.aborted || failure) return draining
      draining = (async () => {
        await started
        while (outgoing.length && !signal.aborted && !failure) {
          const batch = dequeueBatch(outgoing)
          const bytes = new Uint8Array(batch.buffer, batch.byteOffset, batch.byteLength)
          const pcm = encode(bytes)
          const index = chunks++
          const reason = await wire.call(
            voiceChunk,
            { id, index, pcm },
            undefined,
            { timeout: replay ? REPLAY_CHUNK_TIMEOUT_MS : LIVE_CHUNK_TIMEOUT_MS },
          )
          progress?.()
          if (reason) interrupt(reason)
        }
      })().catch(fail).finally(() => {
        draining = undefined
        if (outgoing.length && !signal.aborted && !failure) void pump()
      })
      return draining
    }

    function pushBuffered() {
      if (!used || signal.aborted || failure) return
      outgoing.push(buffer.slice(0, used))
      used = 0
    }

    function append(samples: Float32Array | Int16Array) {
      if (signal.aborted || failure) {
        if (replay && failure) return Promise.reject(failure)
        return
      }
      if (samples instanceof Int16Array) {
        pushBuffered()
        for (let offset = 0; offset < samples.length; offset += maxChunkSamples) {
          outgoing.push(samples.subarray(offset, offset + maxChunkSamples))
        }
      } else {
        for (const value of samples) {
          buffer[used++] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)))
          if (used === buffer.length) pushBuffered()
        }
      }
      if (outgoing.length) void pump()
      if (replay) {
        const wait = draining ?? started
        return wait.then(() => { if (failure) throw failure })
      }
    }

    async function finish() {
      pushBuffered()
      if (outgoing.length) void pump()
      await started
      while (draining) await draining
      signal.throwIfAborted()
      if (failure) throw failure
      const results = await wire.call(voiceFinish, { id, chunks }, undefined, { timeout: REPLAY_CHUNK_TIMEOUT_MS })
      complete = true
      off()
      return results
    }

    return { append, finish }
  }
}

export { stream }
