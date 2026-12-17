import { Watch } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage } from '@sand/util'
import { derive, keys, sig } from '@sand/reactive'
import type { VoiceModel } from '../model'

interface CloudLinks {
  saved(): void
  accounts(): void
}

const cloudForm = (kit: Kit, model: VoiceModel, { saved, accounts }: CloudLinks) => {
  const name = sig(model.state.get()?.model ?? '')
  const busy = sig(false)
  const error = sig('')
  const url = derive(() => model.state.get()?.openai?.url)
  const ready = () => !busy.get() && Boolean(name.get().trim())

  const save = async () => {
    if (!ready()) return
    busy.set(true)
    error.set('')
    try {
      await model.use({ destination: 'cloud', model: name.get().trim() })
      saved()
    } catch (failure) {
      error.set(errorMessage(failure))
    } finally {
      busy.set(false)
    }
  }

  const noKey = () =>
    kit.banner({
      tone: 'warning',
      title: 'Add an OpenAI key in Accounts first',
      actions: [kit.secondaryAction({ onClick: accounts }, 'Open Accounts')],
    })

  const form = (address: string) => (
    <div className="flex flex-col gap-4">
      {kit.field({ label: 'Model' }, kit.textInput({ bindValue: name, placeholder: 'gpt-4o-mini-transcribe', onKeyDown: keys({ Enter: () => void save() }) }))}
      {kit.errorText(() => error.get())}
      <div className="flex">{kit.primaryAction({ disabled: () => !ready(), onClick: () => void save() }, 'Save and use')}</div>
      {kit.secondaryText(`Audio goes to ${address} in segments while you dictate. Cancel stops future uploads.`)}
    </div>
  )

  return kit.pageSection({ title: 'Cloud service' }, <Watch source={url}>{address => (address ? form(address) : noKey())}</Watch>)
}

export { cloudForm }
