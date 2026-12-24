import { availableParallelism } from 'node:os'
import { pathToFileURL } from 'node:url'
import { sampleRate } from '../../audio'
import { promptTail } from '../stitch'
import type { Ask, Reply } from './messages'

interface Device {
  deviceType: string
  description: string
}

interface Session {
  run(pcm: Float32Array, params: ReturnType<typeof options> & { signal?: AbortSignal }): Promise<{ text: string; aborted: boolean; truncated: boolean }>
  dispose(): void
}

interface Model {
  supports(feature: string): boolean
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
  loadMs: number
}

function contextPrompt(vocabulary: string[], termsSupported: boolean, prompt: string) {
  const vocab = !termsSupported && vocabulary.length ? vocabulary.join(', ') : ''
  const trimmed = prompt.trim()
  if (vocab && trimmed) return `${vocab}\n${trimmed}`
  return vocab || trimmed
}

function options(model: Model, vocabulary: string[] = [], prompt = '') {
  const terms = vocabulary.length > 0 && model.supports('vocabulary')
  const context = model.supports('context_prompt') ? contextPrompt(vocabulary, terms, prompt) : ''
  return {
    timestamps: 'none',
    ...(model.supports('transcript_style') && { transcriptStyle: 'clean' }),
    ...(model.supports('pnc') && { pnc: 'on' }),
    ...(model.supports('itn') && { itn: 'on' }),
    ...(terms && { vocabulary }),
    ...(context && { prompt: context }),
  } as const
}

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
  typeof message === 'object' && message !== null && 'id' in message && typeof message.id === 'number' && 'pcm' in message && message.pcm instanceof Float32Array

const preferred = (devices: Device[]) => ['gpu', 'igpu', 'accel', 'cpu'].flatMap(kind => devices.filter(device => device.deviceType === kind))

const loadOn = async (engine: Engine, device: Device): Promise<Loaded> => {
  const start = performance.now()
  const model = await engine.TranscribeModel.load(modelFile, { device })
  let session: Session | undefined
  try {
    session = model.createSession({ nThreads: Math.min(16, Math.ceil(availableParallelism() / 2)) })
    await session.run(new Float32Array(sampleRate), options(model))
    return { session, model, device, loadMs: Math.round(performance.now() - start) }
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
  return loadOn(engine, first).catch(error => {
    console.error(messageOf(error))
    return loadFirst(engine, rest)
  })
}

const start = async () => {
  const engine: Engine = await import(pathToFileURL(entry).href)
  const devices = preferred(await engine.getAvailableBackendsAsync())
  let loaded = await loadFirst(engine, devices)

  const cpu = devices.find(device => device.deviceType === 'cpu')

  const againOnCpu = async (pcm: Float32Array, signal: AbortSignal, vocabulary: string[], prompt: string, error: unknown) => {
    signal.throwIfAborted()
    if (!cpu || loaded.device === cpu) throw error
    console.error(messageOf(error))
    loaded.session.dispose()
    loaded.model.dispose()
    loaded = await loadOn(engine, cpu)
    send({ kind: 'loaded', device: cpu.description, loadMs: loaded.loadMs })
    return loaded.session.run(pcm, { ...options(loaded.model, vocabulary, prompt), signal })
  }

  async function transcribe(pcm: Float32Array, signal: AbortSignal, vocabulary: string[], prompt: string): Promise<string> {
    signal.throwIfAborted()
    const result = await loaded.session.run(pcm, { ...options(loaded.model, vocabulary, prompt), signal }).catch((error: unknown) => againOnCpu(pcm, signal, vocabulary, prompt, error))
    if (result.aborted) throw new Error('Transcription stopped.')
    if (!result.truncated) return result.text.trim()
    if (pcm.length < 4 * sampleRate) throw new Error('The speech engine stopped before the end of the recording. Try again.')
    const middle = quietMiddle(pcm)
    const left = await transcribe(pcm.slice(0, middle), signal, vocabulary, prompt)
    const right = await transcribe(pcm.slice(middle), signal, vocabulary, promptTail(left) || prompt)
    return [left, right].filter(Boolean).join(' ')
  }

  let running: { id: number; controller: AbortController } | undefined
  const answer = async ({ id, pcm, vocabulary, prompt = '' }: Ask) => {
    const controller = new AbortController()
    running = { id, controller }
    try {
      send({ kind: 'text', id, text: await transcribe(pcm, controller.signal, vocabulary, prompt) })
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
  send({ kind: 'loaded', device: loaded.device.description, loadMs: loaded.loadMs })
}

process.on('disconnect', () => process.exit(0))
start().catch(error => send({ kind: 'failed', error: messageOf(error) }))
