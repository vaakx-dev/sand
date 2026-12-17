import { helloField, request, type, wireEvent, type Zod } from '@sand/host-hub/contract'
import type { z } from 'zod'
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

export interface Transcript {
  text: string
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

export const voiceWarm = request('voice.warm', { input: z => z.object({}), output: type<void>() })

export const voiceTranscribe = request('voice.transcribe', {
  input: z => z.object({
    destination: z.enum(['local', 'cloud']).optional(),
    preview: z.boolean().optional(),
    prompt: z.string().max(512).optional(),
    transfer: z.string().min(1),
    size: z.number().int().positive(),
    chunks: z.number().int().positive(),
  }),
  output: type<Transcript>(),
})

export const voiceChanged = wireEvent<VoiceState>('voice.changed')

export const helloVoice = helloField<VoiceState>('voice')
