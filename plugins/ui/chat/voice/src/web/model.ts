import { type Wire, wireHello } from '@sand/devices-contract'
import { derive, sig } from '@sand/reactive'
import type { Context } from 'drydock'
import { type Choice, helloVoice, voiceChanged, voiceState, voiceUse, type VoiceState } from '../contract'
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

  const ready = derive(() => {
    const current = state.get()
    if (current?.destination === 'cloud') return Boolean(current.openai)
    return current?.destination === 'local' && current.local.status === 'ready'
  })

  return {
    state,
    ready,
    refresh: () => void wire.call(voiceState, {}).then(take, error => ctx.report(error)),
    use: async (choice: Choice) => take(await wire.call(voiceUse, choice)),
    stream: stream(wire),
  }
}

type VoiceModel = ReturnType<typeof voiceModel>

export { voiceModel, type VoiceModel }
