import { expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalSpeech } from '../src/runtime/local/speech'
import { createVoice, type Settings } from '../src/runtime/voice'

test('local choices switch independently of the cloud model and survive reopening', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'voice-choice-'))
  const prepare = spyOn(LocalSpeech.prototype, 'prepare').mockResolvedValue(undefined)
  let settings: Settings = { destination: 'off', model: 'remote' }
  const open = () => createVoice({
    folder,
    settings,
    transfers: { received: async () => undefined, async release() {} },
    async save(next) { settings = next },
    openaiKey: () => undefined,
    changed() {},
  })
  try {
    const voice = await open()
    expect((await voice.use({ destination: 'local' })).localModel).toBe('nano')
    await voice.use({ destination: 'local', localModel: 'cohere' })
    expect(voice.state()).toMatchObject({ localModel: 'cohere', model: 'remote' })
    await voice.use({ destination: 'cloud', model: 'other' })
    expect((await voice.use({ destination: 'local' })).localModel).toBe('cohere')
    await voice.use({ destination: 'local', localModel: 'parakeet' })
    await voice.stop()
    const again = await open()
    expect(again.state()).toMatchObject({ destination: 'local', localModel: 'parakeet', model: 'other' })
    await again.stop()
  } finally {
    prepare.mockRestore()
    await rm(folder, { recursive: true, force: true })
  }
})
