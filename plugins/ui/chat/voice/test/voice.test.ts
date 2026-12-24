import { loginKey } from '@sand/accounts/contract'
import { startSand, type Sand } from '@sand/harness'
import { pageLeft } from '@sand/server/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { voiceDictionary, voiceCancel, voiceChunk, voiceFinish, voiceStart, voiceState, voiceUse } from '../src/contract'
import { stream } from '../src/web/stream'

interface Heard {
  prompt: FormDataEntryValue | null
  key: string | null
  model: FormDataEntryValue | null
  audio: Uint8Array
}

const heard: Heard[] = []

const service = Bun.serve({
  port: 0,
  async fetch(request) {
    if (!new URL(request.url).pathname.endsWith('/audio/transcriptions')) return Response.json({ data: [] })
    const form = await request.formData()
    const file = form.get('file')
    heard.push({ prompt: form.get('prompt'), key: request.headers.get('authorization'), model: form.get('model'), audio: file instanceof Blob ? await file.bytes() : new Uint8Array() })
    return Response.json({ text: ' Meet me at the library at noon. ' })
  },
})

const speech = Int16Array.from({ length: 21000 }, (_, index) => index % 2048 - 1024)

const plugins = ['ui/chat/voice']

const start = (home?: string, voice?: Record<string, unknown>) =>
  startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins, ...(home && { home }), ...(voice && { options: { voice } }) })

async function transcribe(sand: Sand, thread?: string) {
  const make = stream({ call: sand.ask, on: () => () => {} })
  const capture = make({ thread, destination: 'cloud', signal: new AbortController().signal, partial() {}, failed() {}, interrupt() {} })
  for (let index = 0; index < speech.length; index += 2048) capture.append(Float32Array.from(speech.subarray(index, index + 2048), value => value / 32768))
  return capture.finish()
}

const saveOpenAiKey = (sand: Sand) => sand.ask(loginKey, { account: 'openai', key: 'sk-test', baseUrl: service.url.href })

const savedConfig = z.object({ plugins: z.object({ voice: z.record(z.string(), z.unknown()) }) })

const savedSettings = async (sand: Sand) => savedConfig.parse(Bun.TOML.parse(await Bun.file(join(sand.home, 'sand.toml')).text())).plugins.voice

let first: Sand

beforeAll(async () => {
  first = await start()
})

afterAll(() => {
  service.stop(true)
  rmSync(first.home, { recursive: true, force: true })
})

test('recordings go nowhere until the user picks a place, then only there, with the choice kept in sand.toml', async () => {
  expect(await first.ask(voiceState, {})).toMatchObject({ destination: 'off', localModel: 'parakeet' })
  await expect(transcribe(first)).rejects.toThrow('Voice is off')

  await first.ask(voiceUse, { destination: 'cloud', model: 'whisper-test' })
  await expect(transcribe(first)).rejects.toThrow('Add an OpenAI API key')
  expect(heard).toHaveLength(0)

  await saveOpenAiKey(first)
  await expect(first.ask(voiceStart, { id: crypto.randomUUID(), destination: 'local' })).rejects.toThrow('Voice settings changed')
  expect(await first.ask(voiceState, {})).toMatchObject({ destination: 'cloud', model: 'whisper-test', openai: { url: service.url.href } })
  expect(await transcribe(first)).toEqual(['Meet me at the library at noon.'])
  expect(heard).toHaveLength(1)
  expect(heard[0]).toMatchObject({ prompt: null, key: 'Bearer sk-test', model: 'whisper-test' })
  expect(heard[0]!.audio.slice(44)).toEqual(new Uint8Array(speech.buffer))
  const chat = first.sessions.thread(first.home)
  chat.append('message', { role: 'user', content: [{ type: 'text', text: 'Check the `Library` module and `buildGraph`.' }] })
  expect(await transcribe(first, chat.id)).toEqual(['Meet me at the library at noon.'])
  expect(heard[1]!.prompt).toBeNull()
  const caller = { device: 'b', kind: 'browser' } as const
  const ask = first.askAs(caller)
  const id = crypto.randomUUID()
  const chunk = { id, index: 0, pcm: 'AQABAA==' }
  await ask(voiceStart, { id, destination: 'cloud' })
  await expect(first.ask(voiceChunk, chunk)).rejects.toThrow('Recording ended')
  await ask(voiceChunk, chunk)
  await expect(ask(voiceChunk, chunk)).rejects.toThrow('out of order')
  await expect(ask(voiceFinish, { id, chunks: 2 })).rejects.toThrow('missing audio')
  await ask(voiceCancel, { id })
  await expect(ask(voiceChunk, chunk)).rejects.toThrow('Recording ended')
  await ask(voiceStart, { id, destination: 'cloud' })
  first.app.emit(pageLeft, caller)
  await expect(ask(voiceChunk, chunk)).rejects.toThrow('Recording ended')
  const settings = await savedSettings(first)
  expect(settings).toEqual({ destination: 'cloud', model: 'whisper-test' })
  const change = { action: 'learn', source: 'library', term: 'Library' } as const
  expect(await first.ask(voiceDictionary, { action: 'learn', source: 'library', term: 'station' })).toEqual([])
  expect(await first.ask(voiceDictionary, change)).toEqual([{ source: 'library', term: 'Library', count: 1 }])
  expect(await transcribe(first)).toEqual(['Meet me at the library at noon.'])
  await first.ask(voiceDictionary, change)
  await first.app.dispose()

  const again = await start(first.home, settings)
  await saveOpenAiKey(again)
  expect(await again.ask(voiceDictionary, { action: 'list' })).toEqual([{ source: 'library', term: 'Library', count: 2 }])
  expect(await transcribe(again)).toEqual(['Meet me at the Library at noon.'])
  await again.ask(voiceDictionary, { action: 'save', previous: 'library', source: 'noon', term: 'midday' })
  expect(await transcribe(again)).toEqual(['Meet me at the library at midday.'])
  expect(await again.ask(voiceDictionary, { action: 'delete', source: 'noon' })).toEqual([])
  await again.ask(voiceUse, { destination: 'off' })
  await expect(transcribe(again)).rejects.toThrow('Voice is off')
  expect(heard).toHaveLength(5)
  await again.app.dispose()
})
