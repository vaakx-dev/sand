import { helloField, request, type, wireEvent, type Zod } from '@sand/host-hub/contract'
import type { z } from 'zod'
import { chunkSamples } from './audio'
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

export const voiceState = request('voice.state', { input: z => z.object({}), output: type<VoiceState>() })

export const voiceUse = request('voice.use', { input: choice, output: type<VoiceState>() })

const encodedLimit = 4 * Math.ceil(chunkSamples * 2 / 3)

const stream = (z: Zod) => z.object({ id: z.string().uuid() })

export const voiceStart = request('voice.stream.start', {
  input: z => stream(z).extend({ destination: z.enum(['local', 'cloud']) }),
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
