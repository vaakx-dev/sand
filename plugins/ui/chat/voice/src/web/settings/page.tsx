import { Watch } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage } from '@sand/util'
import { settingMark } from '@sand/settings/contract'
import { derive, sig } from '@sand/reactive'
import type { Destination } from '../../contract'
import type { VoiceModel } from '../model'
import { accuracy } from './accuracy'
import { cloudForm } from './cloud'
import { localStatus } from './local'

const voicePage = (kit: Kit, model: VoiceModel, openAccounts: () => void) => {
  model.refresh()
  const pending = sig<Destination | undefined>(undefined)
  const saved = derive(() => model.state.get()?.destination ?? 'off')
  const active = derive(() => pending.get() ?? saved.get())
  const error = sig('')

  const choose = async (destination: Destination) => {
    error.set('')
    if (destination === 'cloud') return pending.set('cloud')
    pending.set(undefined)
    await model.use({ destination }).catch((failure: unknown) => error.set(errorMessage(failure)))
  }

  const details = (destination: Destination) => {
    switch (destination) {
      case 'off':
        return null
      case 'local':
        return localStatus(kit, model, localModel => {
          error.set('')
          void model.use({ destination: 'local', localModel }).catch((failure: unknown) => error.set(errorMessage(failure)))
        })
      case 'cloud':
        return cloudForm(kit, model, { saved: () => pending.set(undefined), accounts: openAccounts })
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {kit.pageSection(
        { title: 'Speech to text', reset: { changed: () => saved.get() !== 'off', run: () => void choose('off') }, ...settingMark('voice-speech') },
        kit.choiceList(
          [
            { value: 'off' as const, label: 'Off (default)' },
            { value: 'local' as const, label: 'This PC', mark: <span className="text-xs text-neutral-500">{'Free · private'}</span> },
            { value: 'cloud' as const, label: 'A cloud service', mark: <span className="text-xs text-neutral-500">OpenAI key</span> },
          ],
          () => active.get(),
          destination => void choose(destination),
          'Speech to text',
        ),
        kit.errorText(() => error.get()),
      )}
      <Watch source={active}>{details}</Watch>
      {accuracy(kit, model)}
    </div>
  )
}

export { voicePage }
