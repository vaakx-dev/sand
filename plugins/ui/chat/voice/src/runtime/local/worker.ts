import { availableParallelism } from 'node:os'
import { pathToFileURL } from 'node:url'
import { sampleRate } from '../../audio'
import { afterOverlap, overlapSamples } from '../../boundary'
import type { Ask, Reply } from './messages'
import { pcmOf } from './wav'

interface Device {
  deviceType: string
  description: string
}

interface Session {
  run(pcm: Float32Array, params: typeof options & { signal?: AbortSignal }): Promise<{ text: string; aborted: boolean; truncated: boolean }>
  dispose(): void
}

interface Model {
  createSession(options: { nThreads: number }): Session
  dispose(): void
}

interface Engine {
  getAvailableBackendsAsync(): Promise<Device[]>
  TranscribeModel: { load(path: string, options: { device: Device }): Promise<Model> }
}

interface Loaded {
  session: Session
  model: Model
  device: Device
}

const options = { transcriptStyle: 'verbatim', timestamps: 'none' } as const

function quietMiddle(pcm: Float32Array) {
  const middle = Math.floor(pcm.length / 2)
  const half = sampleRate / 20
  let quietest = Infinity
  let split = middle
  for (let offset = 0; offset <= sampleRate; offset += sampleRate / 50) {
    for (const center of [middle - offset, middle + offset]) {
      const energy = pcm.subarray(center - half, center + half).reduce((sum, value) => sum + value * value, 0)
      if (energy >= quietest) continue
      quietest = energy
      split = center
    }
  }
  return split
}

const [entry = '', modelFile = ''] = process.argv.slice(2)

const send = (reply: Reply) => process.send?.(reply)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const isAsk = (message: unknown): message is Ask =>
  typeof message === 'object' && message !== null && 'id' in message && typeof message.id === 'number' && 'file' in message && typeof message.file === 'string'

const preferred = (devices: Device[]) => [...devices.filter(device => device.deviceType === 'gpu'), ...devices.filter(device => device.deviceType === 'cpu')]

const loadOn = async (engine: Engine, device: Device): Promise<Loaded> => {
  const model = await engine.TranscribeModel.load(modelFile, { device })
  let session: Session | undefined
  try {
    session = model.createSession({ nThreads: Math.min(4, availableParallelism()) })
    await session.run(new Float32Array(sampleRate), options)
    return { session, model, device }
  } catch (error) {
    session?.dispose()
    model.dispose()
    throw error
  }
}

const loadFirst = async (engine: Engine, devices: Device[]): Promise<Loaded> => {
  const [first, ...rest] = devices
  if (!first) throw new Error('The speech engine found no device to run on')
  if (!rest.length) return loadOn(engine, first)
  return loadOn(engine, first).catch(() => loadFirst(engine, rest))
}

const start = async () => {
  const engine: Engine = await import(pathToFileURL(entry).href)
  const devices = preferred(await engine.getAvailableBackendsAsync())
  let loaded = await loadFirst(engine, devices)

  const cpu = devices.find(device => device.deviceType === 'cpu')

  const againOnCpu = async (pcm: Float32Array, signal: AbortSignal, error: unknown) => {
    signal.throwIfAborted()
    if (!cpu || loaded.device === cpu) throw error
    loaded.session.dispose()
    loaded.model.dispose()
    loaded = await loadOn(engine, cpu)
    send({ kind: 'loaded', device: cpu.description })
    return loaded.session.run(pcm, { ...options, signal })
  }

  async function transcribe(pcm: Float32Array, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    const result = await loaded.session.run(pcm, { ...options, signal }).catch((error: unknown) => againOnCpu(pcm, signal, error))
    if (result.aborted) throw new Error('Transcription stopped.')
    if (!result.truncated) return result.text.trim()
    if (pcm.length < 4 * sampleRate) throw new Error('The speech engine stopped before the end of the recording. Try again.')
    const middle = quietMiddle(pcm)
    const left = await transcribe(pcm.slice(0, middle + overlapSamples / 2), signal)
    const right = await transcribe(pcm.slice(middle - overlapSamples / 2), signal)
    return afterOverlap(left, right)
  }

  let running: { id: number; controller: AbortController } | undefined
  const answer = async ({ id, file }: Ask) => {
    const controller = new AbortController()
    running = { id, controller }
    try {
      send({ kind: 'text', id, text: await transcribe(pcmOf(await Bun.file(file).bytes()), controller.signal) })
    } catch (error) {
      send({ kind: 'error', id, error: messageOf(error) })
    } finally {
      running = undefined
    }
  }

  process.on('message', message => {
    if (isAsk(message)) return void answer(message)
    if (typeof message === 'object' && message !== null && 'cancel' in message && running && running.id === message.cancel) running.controller.abort()
  })
  send({ kind: 'loaded', device: loaded.device.description })
}

process.on('disconnect', () => process.exit(0))
start().catch(error => send({ kind: 'failed', error: messageOf(error) }))
