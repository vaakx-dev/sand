import { errorMessage } from '@sand/util'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { sampleRate } from '../../audio'
import type { Local } from '../../contract'
import { models, type ModelId } from '../../models'
import { download, type Source, type Step } from './download'
import { Engine } from './engine'
import { engineEntry, installed, installEngine, platformProblem } from './install'
import { normalizeSpeech } from '../normalize'

const sourceOf = (id: ModelId): Source => {
  const { file, revision, bytes, sha256 } = models[id]
  const repo = file.replace('-Q8_0.gguf', '-gguf')
  return { url: `https://huggingface.co/handy-computer/${repo}/resolve/${revision}/${file}`, bytes, sha256 }
}

const PROGRESS_MS = 250

interface Files {
  engine: string
  model: string
}

const filesIn = (folder: string, id: ModelId): Files => ({ engine: join(folder, 'engine'), model: join(folder, 'models', models[id].file) })

const modelPresent = (file: string, bytes: number) => stat(file).then(info => info.size === bytes, () => false)

const firstStatus = async (files: Files, source: Source): Promise<Local> => {
  const problem = await platformProblem()
  if (problem) return { status: 'unsupported', message: problem }
  return (await installed(files.engine)) && (await modelPresent(files.model, source.bytes)) ? { status: 'ready' } : { status: 'missing', bytes: source.bytes }
}

class LocalSpeech {
  readonly #files: Files
  readonly #source: Source
  readonly #changed: () => void
  readonly #engine: Engine
  #status: Local
  #setup: { done: Promise<void>; abort: AbortController } | undefined
  #lastProgress = 0

  private constructor(files: Files, source: Source, status: Local, changed: () => void) {
    this.#files = files
    this.#source = source
    this.#status = status
    this.#changed = changed
    this.#engine = new Engine({ entry: engineEntry(files.engine), model: files.model, loaded: device => this.#set({ status: 'ready', device }) })
  }

  static async open(folder: string, changed: () => void, id: ModelId) {
    const files = filesIn(folder, id)
    const source = sourceOf(id)
    return new LocalSpeech(files, source, await firstStatus(files, source), changed)
  }

  status() {
    return this.#status
  }

  prepare() {
    if (this.#setup) return this.#setup.done
    const abort = new AbortController()
    const done = this.#setUp(abort.signal).finally(() => (this.#setup = undefined))
    this.#setup = { done, abort }
    return done
  }

  warm() {
    return this.#engine.warm()
  }

  transcribe(pcm: Float32Array, preview: boolean, signal: AbortSignal, vocabulary: string[], prompt = '') {
    if (this.#status.status !== 'ready') throw new Error('The speech model on this PC isn’t ready yet. See Settings › Voice.')
    const normalized = normalizeSpeech(pcm)
    const padding = Math.round(sampleRate * 0.25)
    const padded = new Float32Array(normalized.length + 2 * padding)
    padded.set(normalized, padding)
    return this.#engine.transcribe(padded, preview, signal, vocabulary, prompt)
  }

  stop() {
    this.#setup?.abort.abort()
    this.#engine.stop()
    return this.#setup?.done
  }

  async #setUp(signal: AbortSignal) {
    try {
      const problem = await platformProblem()
      if (problem) return this.#set({ status: 'unsupported', message: problem })
      this.#set({ status: 'installing' })
      await installEngine(this.#files.engine)
      signal.throwIfAborted()
      if (!(await modelPresent(this.#files.model, this.#source.bytes))) await download({ source: this.#source, file: this.#files.model, signal, progress: step => this.#progress(step) })
      signal.throwIfAborted()
      this.#set({ status: 'checking' })
      await this.#engine.warm()
    } catch (error) {
      this.#set(signal.aborted ? await firstStatus(this.#files, this.#source) : { status: 'failed', message: errorMessage(error) })
    }
  }

  #progress(step: Step) {
    const now = Date.now()
    const finished = step.status === 'downloading' && step.done === step.total
    if (step.status === 'downloading' && this.#status.status === 'downloading' && !finished && now - this.#lastProgress < PROGRESS_MS) return
    this.#lastProgress = now
    this.#set(step)
  }

  #set(status: Local) {
    this.#status = status
    this.#changed()
  }
}

export { LocalSpeech }
