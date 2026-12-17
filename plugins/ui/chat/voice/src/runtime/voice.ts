import type { SavedKey } from '@sand/accounts/contract'
import type { Transfers } from '@sand/transfers/contract'
import { serial } from '@sand/util'
import { mkdir } from 'node:fs/promises'
import type { Choice, Destination, VoiceState } from '../contract'
import { transcribeInCloud } from './cloud'
import type { ModelId } from '../models'
import { defaultModel, LocalSpeech } from './local/speech'

interface Settings {
  destination: Destination
  model: string
  localModel?: ModelId
}

interface VoiceOptions {
  folder: string
  transfers: Pick<Transfers, 'received' | 'release'>
  settings: Settings
  save(settings: Settings): Promise<void>
  openaiKey(): SavedKey | undefined
  changed(state: VoiceState): void
}

interface Upload {
  destination?: Destination
  preview?: boolean
  prompt?: string
  transfer: string
  chunks: number
  size: number
}

const OPENAI_URL = 'https://api.openai.com/v1'

const OFF = 'Voice is off. Choose where your speech is turned into text in Settings › Voice.'

const NO_KEY = 'Add an OpenAI API key in Settings › Accounts to use a cloud service for voice.'

const createVoice = async ({ folder, transfers, settings: initial, save, openaiKey, changed }: VoiceOptions) => {
  await mkdir(folder, { recursive: true })
  let settings = initial
  let localModel = initial.localModel ?? (await defaultModel(folder))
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

  const prepareLocal = () => {
    if (local.status().status !== 'ready') void local.prepare()
  }

  const use = (choice: Choice) => queue(async () => {
    const next = { ...settings, ...choice }
    if (choice.destination === 'local') next.localModel = choice.localModel ?? localModel
    await save(next)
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

  const warm = async () => {
    if (settings.destination === 'local') await local.warm()
  }

  const inCloud = (file: string, prompt?: string) => {
    const account = openai()
    if (!account) throw new Error(NO_KEY)
    return transcribeInCloud({ ...account, model: settings.model }, Bun.file(file), prompt)
  }

  const transcribeFile = (file: string, preview: boolean, prompt?: string) => {
    switch (settings.destination) {
      case 'off':
        throw new Error(OFF)
      case 'local':
        return local.transcribe(file, preview)
      case 'cloud':
        return inCloud(file, prompt)
    }
  }

  const transcribe = async ({ transfer, chunks, size, destination, prompt, preview = false }: Upload) => {
    try {
      if (settings.destination === 'off') throw new Error(OFF)
      const file = await transfers.received(transfer, chunks, size)
      if (!file) throw new Error('The recording was empty')
      if ((destination && destination !== settings.destination) || (preview && settings.destination !== 'local')) throw new Error('Voice settings changed. Restore the original destination before retrying.')
      return { text: await transcribeFile(file, preview, prompt) }
    } finally {
      await transfers.release(transfer)
    }
  }

  if (settings.destination === 'local') prepareLocal()

  return { state, use, warm, transcribe, stop: () => local.stop() }
}

export { createVoice, type Settings }
