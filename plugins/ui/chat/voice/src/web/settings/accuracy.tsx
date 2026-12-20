import { sig } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage } from '@sand/util'
import { Watch } from '@sand/web-client/web/contract'
import type { DictionaryAction, DictionaryEntry } from '../../contract'
import type { VoiceModel } from '../model'

function dictionary(kit: Kit, model: VoiceModel) {
  const original = sig<string | undefined>(undefined)
  const source = sig('')
  const term = sig('')
  const error = sig('')
  const edit = (entry?: DictionaryEntry) => {
    original.set(entry?.source)
    source.set(entry?.source ?? '')
    term.set(entry?.term ?? '')
    error.set('')
  }
  async function change(action: DictionaryAction) {
    try {
      await model.dictionary(action)
      edit()
    } catch (failure) {
      error.set(errorMessage(failure))
    }
  }
  void change({ action: 'list' })
  const save = () => void change({ action: 'save', source: source.get().trim() || term.get(), term: term.get(), previous: original.get() })
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-40 flex-1">{kit.field({ label: 'Heard as (optional)' }, kit.textInput({ bindValue: source, placeholder: 'dry dock' }))}</div>
        <div className="min-w-40 flex-1">{kit.field({ label: 'Write as' }, kit.textInput({ bindValue: term, placeholder: 'drydock' }))}</div>
        {kit.primaryAction({ onClick: save, disabled: () => !term.get().trim() }, () => original.get() ? 'Save' : 'Add')}
        <Watch source={original}>{value => value && kit.secondaryAction({ onClick: () => edit() }, 'Cancel')}</Watch>
      </div>
      {kit.errorText(() => error.get())}
      <Watch source={model.entries}>{entries => entries.map(entry => (
        <div className="flex items-center gap-2" key={entry.source}>
          <span className="flex-1 break-words text-sm">{entry.source === entry.term ? entry.term : `${entry.source} → ${entry.term}`}</span>
          {kit.secondaryAction({ size: 'sm', onClick: () => edit(entry) }, 'Edit')}
          {kit.secondaryAction({ size: 'sm', onClick: () => void change({ action: 'delete', source: entry.source }) }, 'Delete')}
        </div>
      ))}</Watch>
    </div>
  )
}

function cleanup(kit: Kit, model: VoiceModel, close: () => void) {
  const url = sig(model.state.get()?.cleanupUrl ?? '')
  const name = sig(model.state.get()?.cleanupModel ?? '')
  const error = sig('')
  async function save(address: string, modelName: string) {
    try {
      await model.configure(address, modelName)
      close()
    } catch (failure) {
      error.set(errorMessage(failure))
    }
  }
  return (
    <div className="flex flex-col gap-3 p-3">
      {kit.secondaryText('Your transcript and vocabulary go to this OpenAI-compatible server. Use localhost or a private LAN IP address.')}
      {kit.field({ label: 'Local server' }, kit.textInput({ bindValue: url, placeholder: 'http://localhost:11434/v1' }))}
      {kit.field({ label: 'Model name' }, kit.textInput({ bindValue: name, placeholder: 'llama3.2' }))}
      {kit.errorText(() => error.get())}
      <div className="flex gap-2">
        {kit.primaryAction({ disabled: () => !url.get().trim() || !name.get().trim(), onClick: () => void save(url.get(), name.get()) }, 'Save and enable')}
        {model.state.get()?.cleanupUrl && kit.secondaryAction({ onClick: () => void save('', '') }, 'Turn off')}
      </div>
    </div>
  )
}

function accuracy(kit: Kit, model: VoiceModel) {
  const open = sig<'dictionary' | 'cleanup' | undefined>(undefined)
  const toggle = (section: 'dictionary' | 'cleanup') => () => open.update(current => current === section ? undefined : section)
  return kit.settingsSection(
    { title: 'Accuracy', ...settingMark('voice-accuracy') },
    kit.settingsRow(
      { title: 'Personal dictionary', detail: 'Learns short corrections you make before sending.' },
      kit.secondaryAction({ onClick: toggle('dictionary') }, () => open.get() === 'dictionary' ? 'Close' : 'Manage'),
    ),
    <Watch source={open}>{section => section === 'dictionary' && dictionary(kit, model)}</Watch>,
    kit.settingsRow(
      { title: 'Local model cleanup', detail: () => model.state.get()?.cleanupModel || 'Off. Use a local model to resolve spoken corrections.' },
      kit.secondaryAction({ onClick: toggle('cleanup') }, () => open.get() === 'cleanup' ? 'Close' : 'Configure'),
    ),
    <Watch source={open}>{section => section === 'cleanup' && cleanup(kit, model, () => open.set(undefined))}</Watch>,
  )
}

export { accuracy }
