import { type Wire, wireHello } from '@sand/devices-contract'
import { derive, sig } from '@sand/reactive'
import type { Context } from 'drydock'
import { type DictionaryAction, type DictionaryEntry, type Replacement, voiceCleanup, voiceDictionary, type Choice, helloVoice, voiceChanged, voiceState, voiceUse, type VoiceState } from '../contract'
import { stream } from './stream'

const voiceModel = (ctx: Context, wire: Wire) => {
  const state = sig<VoiceState | undefined>(undefined)
  const take = (next: VoiceState | undefined) => {
    if (next) state.set(next)
  }
  const hello = () => take(wire.hello(helloVoice))
  ctx.on(wireHello, hello)
  if (wire.ready()) hello()
  ctx.effect(() => wire.on(voiceChanged, take))

  const entries = sig<DictionaryEntry[]>([])
  const dictionary = async (action: DictionaryAction) => entries.set(await wire.call(voiceDictionary, action))
  const ready = derive(() => {
    const current = state.get()
    if (current?.destination === 'cloud') return Boolean(current.openai)
    return current?.destination === 'local' && current.local.status === 'ready'
  })

  return {
    state, entries, dictionary,
    learn: (edit: Replacement) => void dictionary({ action: 'learn', ...edit }).catch(error => ctx.report(error)),
    configure: async (cleanupUrl: string, cleanupModel: string) => take(await wire.call(voiceCleanup, { cleanupUrl, cleanupModel })),
    ready,
    refresh: () => void wire.call(voiceState, {}).then(take, error => ctx.report(error)),
    use: async (choice: Choice) => take(await wire.call(voiceUse, choice)),
    stream: stream(wire),
  }
}

type VoiceModel = ReturnType<typeof voiceModel>

export { voiceModel, type VoiceModel }
