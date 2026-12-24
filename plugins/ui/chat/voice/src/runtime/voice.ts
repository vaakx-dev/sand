import type { SavedKey } from '@sand/accounts/contract'
import type { Caller } from '@sand/host-hub/contract'
import { serial } from '@sand/util'
import { mkdir } from 'node:fs/promises'
import { cleaner } from '../words'
import { endpoint, refine, type Cleanup } from './cleanup'
import type { Replacement, Choice, Destination, PartialText, VoiceState } from '../contract'
import { transcribeInCloud } from './cloud'
import { defaultModel, type ModelId } from '../models'
import { Stream } from './stream'
import { LocalSpeech } from './local/speech'

interface Settings extends Cleanup {
  destination: Destination
  model: string
  localModel?: ModelId
}

interface VoiceOptions {
  dictionary(): Replacement[]
  vocabulary(thread: string | undefined, entries: Replacement[]): string[]
  folder: string
  settings: Settings
  save(settings: Settings): Promise<void>
  openaiKey(): SavedKey | undefined
  changed(state: VoiceState): void
}

const OPENAI_URL = 'https://api.openai.com/v1'

const OFF = 'Voice is off. Choose where your speech is turned into text in Settings › Voice.'

const NO_KEY = 'Add an OpenAI API key in Settings › Accounts to use a cloud service for voice.'

const createVoice = async ({ folder, dictionary, vocabulary, settings: initial, save, openaiKey, changed }: VoiceOptions) => {
  await mkdir(folder, { recursive: true })
  let settings = initial
  let localModel = initial.localModel ?? defaultModel
  const queue = serial()

  const openai = () => {
    const found = openaiKey()
    return found && { key: found.key, url: found.baseUrl || OPENAI_URL }
  }

  const state = (): VoiceState => {
    const account = openai()
    return { ...settings, localModel, local: local.status(), ...(account && { openai: { url: account.url } }) }
  }

  const open = (id: ModelId) => LocalSpeech.open(folder, () => changed(state()), id)
  let local = await open(localModel)

  const streams = new Map<Caller, Stream>()

  function cancel(caller: Caller, reason: string, id?: string) {
    const active = streams.get(caller)
    if (!active || (id && active.id !== id)) return
    streams.delete(caller)
    active.cancel(reason)
  }

  function cancelAll() {
    for (const caller of streams.keys()) cancel(caller, 'settings changed')
  }

  function warm() {
    if (settings.destination === 'local' && local.status().status === 'ready') void local.warm().catch(() => undefined)
  }

  function prepareLocal() {
    if (local.status().status === 'ready') warm()
    else void local.prepare()
  }

  const use = (choice: Choice) => queue(async () => {
    const next = { ...settings, ...choice }
    if (choice.destination === 'local') next.localModel = choice.localModel ?? localModel
    await save(next)
    cancelAll()
    if (next.localModel && next.localModel !== localModel) {
      await local.stop()
      local = await open(next.localModel)
      localModel = next.localModel
    }
    settings = next
    if (choice.destination === 'local') prepareLocal()
    else await local.stop()
    changed(state())
    return state()
  })

  const configure = (cleanup: Required<Cleanup>) => queue(async () => {
    if (cleanup.cleanupUrl || cleanup.cleanupModel) {
      if (!cleanup.cleanupUrl || !cleanup.cleanupModel) throw new Error('Enter both a local address and a model.')
      endpoint(cleanup.cleanupUrl)
    }
    const next = { ...settings, ...cleanup }
    await save(next)
    settings = next
    changed(state())
    return state()
  })

  function start(caller: Caller, input: { id: string; destination: Destination; thread?: string; replay?: boolean }, partial: (result: PartialText) => void) {
    const { id, destination, thread, replay } = input
    if (settings.destination === 'off') throw new Error(OFF)
    if (destination !== settings.destination) throw new Error('Voice settings changed. Start recording again.')
    const account = openai()
    if (destination === 'cloud' && !account) throw new Error(NO_KEY)
    if (destination === 'local' && local.status().status !== 'ready') throw new Error('The local speech model is not ready.')
    if (streams.has(caller)) throw new Error('A recording is already in progress.')
    warm()
    const { model } = settings
    const entries = dictionary()
    const terms = vocabulary(thread, entries)
    const cleanup = settings
    const recognition = destination === 'cloud' && account ? {
      model,
      recognize: (pcm: Float32Array, signal: AbortSignal, prompt: string) => transcribeInCloud({ ...account, model }, pcm, signal, prompt),
    } : {
      model: localModel,
      recognize: (pcm: Float32Array, signal: AbortSignal, prompt: string) => local.transcribe(pcm, false, signal, terms, prompt),
      preview: (pcm: Float32Array, signal: AbortSignal, prompt: string) => local.transcribe(pcm, true, signal, terms, prompt),
    }
    const cleanText = (text: string) => cleaner(entries, terms)(text)
    streams.set(caller, new Stream({
      id, partial, replay, ...recognition,
      cleanPreview: cleanText,
      finalize: async (text, signal) => {
        const clean = cleanText(text)
        return refine(clean, terms, cleanup, signal)
      },
    }))
  }

  function stream(caller: Caller, id: string) {
    const active = streams.get(caller)
    if (!active || active.id !== id) throw new Error('Recording ended. Start recording again.')
    return active
  }

  async function finish(caller: Caller, id: string, chunks: number) {
    const active = stream(caller, id)
    const text = await active.finish(chunks)
    if (streams.get(caller) === active) streams.delete(caller)
    return text
  }

  function stop() {
    cancelAll()
    return local.stop()
  }

  if (settings.destination === 'local') prepareLocal()

  return { state, use, configure, warm, start, stream, finish, cancel, stop }
}

export { createVoice, type Settings }
