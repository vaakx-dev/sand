import { When, Watch } from '@sand/web-client/web/contract'
import type { ComposerView } from '@sand/composer/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { IconName, Kit } from '@sand/ui-kit/contract'
import { percent } from '@sand/util'
import { derive } from '@sand/reactive'
import { type VoiceState } from '../contract'
import type { VoiceModel } from './model'
import type { Phase, session } from './session'
import { gesture } from './gesture'
import { canRecord } from './recorder'

interface MicParts {
  kit: Kit
  model: VoiceModel
  dictation: ReturnType<typeof session>
  here: ComposerView
  toasts: Toasts
  native(): boolean
  openSettings(): void
}

type Look = 'blocked' | 'setup' | 'preparing' | 'ready' | Exclude<Phase, 'idle'>

const NEEDS_HTTPS = 'Voice needs a secure address. Open sand over HTTPS, such as Tailscale HTTPS from the Devices page.'

const PREPARING = new Set(['installing', 'downloading', 'checking'])

const glyphs: Record<Look, IconName | 'busy'> = {
  starting: 'busy',
  retry: 'mic',
  blocked: 'mic-off',
  setup: 'mic',
  preparing: 'busy',
  ready: 'mic',
  recording: 'stop',
  transcribing: 'busy',
}

const tones: Record<Look, string> = {
  starting: 'text-neutral-400',
  retry: 'text-neutral-100',
  blocked: 'text-neutral-500',
  setup: 'text-neutral-400 hover:text-neutral-100',
  preparing: 'text-neutral-400',
  ready: 'text-neutral-400 hover:text-neutral-100',
  recording: 'bg-danger-500 text-white hover:bg-danger-400',
  transcribing: 'text-neutral-400',
}

const waitingTitle = (state: VoiceState | undefined) => {
  if (!state || state.destination === 'off') return 'Set up voice input'
  if (state.destination === 'cloud') return 'Add an OpenAI API key in Settings › Accounts'
  const local = state.local
  switch (local.status) {
    case 'downloading':
      return `Downloading the speech model… ${percent(local.done / local.total)}`
    case 'failed':
    case 'unsupported':
      return local.message
    case 'missing':
      return 'Set up voice input'
    default:
      return 'Getting the speech model ready…'
  }
}

const lookOf = (phase: Phase, state: VoiceState | undefined, ready: boolean, native: boolean): Look => {
  if (phase !== 'idle') return phase
  if (!native && !canRecord()) return 'blocked'
  if (ready) return 'ready'
  return state?.destination === 'local' && PREPARING.has(state.local.status) ? 'preparing' : 'setup'
}

const titleOf = (look: Look, state: VoiceState | undefined) => {
  switch (look) {
    case 'starting':
      return 'Starting microphone…'
    case 'retry':
      return 'Retry dictation'
    case 'blocked':
      return NEEDS_HTTPS
    case 'ready':
      return 'Dictate'
    case 'recording':
      return 'Stop and add the words'
    case 'transcribing':
      return 'Turning speech into text…'
    default:
      return waitingTitle(state)
  }
}

const glyph = (kit: Kit, name: IconName | 'busy') => (name === 'busy' ? kit.spinner('md') : kit.icon(name, name === 'stop' ? 14 : 'md', name === 'stop'))

const micButton = ({ kit, model, here, toasts, openSettings, dictation, native }: MicParts) => {
  const { since, level, start, finish } = dictation
  const recovery = derive(() => {
    if (dictation.phase.get() !== 'idle') return
    return dictation.saved.get().find(clip => clip.thread === (here.conversation() ?? ''))
  })
  const phase = derive(() => recovery.get() ? 'retry' : dictation.phase.get())
  const discard = () => {
    const clip = recovery.get()
    if (clip) dictation.forget(clip.id)
    else dictation.discard()
  }
  const look = derive(() => lookOf(phase.get(), model.state.get(), model.ready.get(), native()))
  const press = () => {
    switch (look.get()) {
      case 'blocked':
        return void toasts.show({ tone: 'warning', title: NEEDS_HTTPS })
      case 'ready':
        return void start(here, model.state.get()?.destination === 'local' ? 'local' : 'cloud')
      case 'retry': {
        const clip = recovery.get()
        return void (clip ? dictation.retry(here, clip.id) : finish())
      }
      case 'recording':
        return void finish()
      case 'starting':
      case 'transcribing':
        return
      default:
        return openSettings()
    }
  }

  const recordingNow = () => phase.get() === 'recording'

  return (
    <span className="inline-flex items-center gap-1">
      <When source={recordingNow}>
        {() => (
          <span className="inline-flex items-center gap-1 text-xs text-neutral-400">
            <Watch source={level}>{value => <span className="inline-block w-1 rounded-full bg-danger-500" style={{ height: 3 + value * 15 }} />}</Watch>
            {kit.elapsed(() => since.get())}
          </span>
        )}
      </When>
      <When source={() => phase.get() !== 'idle' && phase.get() !== 'retry'}>
        {() => kit.iconButton({ size: 'sm', title: 'Cancel', 'aria-label': 'Cancel dictation', onClick: discard }, kit.icon('x', 'sm'))}
      </When>
      <When source={() => phase.get() === 'retry'}>
        {() => <>
          {kit.secondaryAction({ onClick: press }, 'Retry')}
          {kit.iconButton({ size: 'sm', title: 'Discard recording', 'aria-label': 'Discard recording', onClick: discard }, kit.icon('x', 'sm'))}
        </>}
      </When>
      <When source={() => phase.get() !== 'retry'}>{() => kit.roundButton(
        {
          title: () => titleOf(look.get(), model.state.get()),
          'aria-label': () => titleOf(look.get(), model.state.get()),
          'aria-pressed': () => String(recordingNow()),
          'data-voice': () => look.get(),
          class: ['touch-none select-none', () => tones[look.get()]],
          onMount: gesture({ ready: () => look.get() === 'ready', recordingSince: () => since.get(), press, finish }),
        },
        <Watch source={look}>{current => glyph(kit, glyphs[current])}</Watch>,
      )}</When>
    </span>
  )
}

export { micButton }
