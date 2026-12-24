import { helloField, request, type, wireEvent, type Zod } from '@sand/host-hub/contract'
import type { z } from 'zod'
import { maxChunkSamples } from './audio'
import { modelIds, type ModelId } from './models'

export const destinations = ['off', 'local', 'cloud'] as const

export type Destination = (typeof destinations)[number]

export type Local =
  | { status: 'missing'; bytes: number }
  | { status: 'unsupported'; message: string }
  | { status: 'installing' }
  | { status: 'downloading'; done: number; total: number }
  | { status: 'checking' }
  | { status: 'ready'; device?: string }
  | { status: 'failed'; message: string }

export interface VoiceState {
  destination: Destination
  local: Local
  localModel: ModelId
  model: string
  cleanupUrl?: string
  cleanupModel?: string
  openai?: { url: string }
}

export interface PartialText {
  id: string
  index: number
  text: string
  committed: boolean
}

export const defaultCloudModel = 'gpt-4o-mini-transcribe'

const cloudChoice = (z: Zod) => z.object({ destination: z.literal('cloud'), model: z.string().trim().min(1) })

const choice = (z: Zod) => z.discriminatedUnion('destination', [
  z.object({ destination: z.literal('off') }),
  z.object({ destination: z.literal('local'), localModel: z.enum(modelIds).optional() }),
  cloudChoice(z),
])

export type Choice = z.output<ReturnType<typeof choice>>

export interface Replacement {
  source: string
  term: string
}

export interface DictionaryEntry extends Replacement {
  count: number
}

const entry = (z: Zod) => z.string().trim().min(1).max(64).regex(/^[^\r\n]+$/)

const dictionaryAction = (z: Zod) => z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('delete'), source: entry(z) }),
  z.object({ action: z.literal('save'), source: entry(z), term: entry(z), previous: entry(z).optional() }),
  z.object({ action: z.literal('learn'), source: entry(z), term: entry(z) }),
])

export type DictionaryAction = z.output<ReturnType<typeof dictionaryAction>>

export const voiceDictionary = request('voice.dictionary', {
  input: dictionaryAction,
  output: type<DictionaryEntry[]>(),
})

export const voiceCleanup = request('voice.cleanup', {
  input: z => z.object({ cleanupUrl: z.string().trim().max(512), cleanupModel: z.string().trim().max(128) }),
  output: type<VoiceState>(),
})

export const voiceState = request('voice.state', { input: z => z.object({}), output: type<VoiceState>() })

export const voiceUse = request('voice.use', { input: choice, output: type<VoiceState>() })

const encodedLimit = 4 * Math.ceil(maxChunkSamples * 2 / 3)

const stream = (z: Zod) => z.object({ id: z.string().uuid() })

export const voiceStart = request('voice.stream.start', {
  input: z => stream(z).extend({ destination: z.enum(['local', 'cloud']), thread: z.string().max(128).optional(), replay: z.boolean().optional() }),
  output: type<void>(),
})

export const voiceChunk = request('voice.stream.chunk', {
  input: z => stream(z).extend({ index: z.number().int().nonnegative(), pcm: z.string().min(4).max(encodedLimit).base64() }),
  output: type<string | undefined>(),
})

export const voiceFinish = request('voice.stream.finish', {
  input: z => stream(z).extend({ chunks: z.number().int().nonnegative() }),
  output: type<string[]>(),
})

export const voiceCancel = request('voice.stream.cancel', { input: stream, output: type<void>() })

export const voicePartial = wireEvent<PartialText>('voice.stream.partial')

export const voiceChanged = wireEvent<VoiceState>('voice.changed')

export const helloVoice = helloField<VoiceState>('voice')
