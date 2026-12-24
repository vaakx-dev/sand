import { trimSlash } from '@sand/util'
import { z } from 'zod'
import { sampleRate } from '../audio'
import { normalizeSpeech } from './normalize'

const WAV_HEADER_BYTES = 44

const writeText = (view: DataView, at: number, text: string) => [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)))

const wavOf = (samples: Float32Array) => {
  const size = samples.length * 2
  const view = new DataView(new ArrayBuffer(WAV_HEADER_BYTES + size))
  writeText(view, 0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  writeText(view, 8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(view, 36, 'data')
  view.setUint32(40, size, true)
  samples.forEach((sample, index) => view.setInt16(WAV_HEADER_BYTES + index * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true))
  return new Blob([view.buffer], { type: 'audio/wav' })
}

interface Service {
  url: string
  key: string
  model: string
}

const TIMEOUT_MS = 60_000

const UNAUTHORIZED = new Set([401, 403])

const answer = z.object({ text: z.string() })

const refusal = async (response: Response) => {
  if (UNAUTHORIZED.has(response.status)) return 'The speech service refused your OpenAI key. Check it in Settings › Accounts.'
  const detail = (await response.text().catch(() => '')).trim().slice(0, 300)
  return `The speech service answered HTTP ${response.status}${detail ? `: ${detail}` : ''}`
}

const ULTRA_QUIET_RMS = 0.008

const transcribeInCloud = async ({ url, key, model }: Service, pcm: Float32Array, signal: AbortSignal, prompt: string) => {
  const form = new FormData()
  form.append('file', wavOf(normalizeSpeech(pcm, ULTRA_QUIET_RMS)), 'speech.wav')
  form.append('model', model)
  if (prompt) form.append('prompt', prompt)
  form.append('response_format', 'json')
  const response = await fetch(`${trimSlash(url)}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'user-agent': 'sand' },
    body: form,
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  })
  if (!response.ok) throw new Error(await refusal(response))
  const parsed = answer.safeParse(await response.json().catch(() => undefined))
  if (!parsed.success) throw new Error("The speech service's answer had no text")
  return parsed.data.text.trim()
}

export { transcribeInCloud }
