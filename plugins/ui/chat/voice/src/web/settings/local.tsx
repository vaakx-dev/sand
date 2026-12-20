import { Watch } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { bytes } from '@sand/util'
import { derive } from '@sand/reactive'
import type { Local } from '../../contract'
import { defaultModel, modelIds, models, type ModelId } from '../../models'
import type { VoiceModel } from '../model'

type Status = Local['status']

const progressOf = (local: Local | undefined) => (local?.status === 'downloading' ? local : { done: 0, total: 1 })

const deviceOf = (local: Local | undefined) => (local?.status === 'ready' && local.device ? `Runs on ${local.device}` : 'Runs on this PC')

const messageOf = (local: Local | undefined) => (local?.status === 'failed' || local?.status === 'unsupported' ? local.message : '')

const localStatus = (kit: Kit, model: VoiceModel, choose: (id: ModelId) => void) => {
  const selected = () => model.state.get()?.localModel ?? defaultModel
  const local = derive(() => model.state.get()?.local)
  const status = derive((): Status | undefined => local.get()?.status)

  const progress = derive(() => progressOf(local.get()))

  const downloading = () => (
    <div className="flex flex-col gap-2 rounded-lg bg-neutral-800 px-3 py-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-neutral-100">Downloading the speech model</span>
        <span className="tabular-nums text-neutral-400">{<Watch source={() => `${bytes(progress.get().done)} of ${bytes(progress.get().total)}`}>{value => value}</Watch>}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-neutral-700" role="progressbar" aria-label="Download progress">
        <Watch source={progress}>{value => <span className="block h-full bg-accent-500 transition-all" style={{ width: `${(value.done / value.total) * 100}%` }} />}</Watch>
      </div>
    </div>
  )

  const view = (shown: Status | undefined) => {
    switch (shown) {
      case 'downloading':
        return downloading()
      case 'installing':
        return kit.banner({ icon: 'spinner', title: 'Installing the speech engine…' })
      case 'checking':
        return kit.banner({ icon: 'spinner', title: 'Checking the speech model…' })
      case 'ready':
        return kit.banner({ tone: 'success', icon: 'circle-check', title: 'Ready', detail: () => deviceOf(local.get()) })
      case 'failed':
        return kit.banner({ tone: 'danger', title: () => messageOf(local.get()), actions: [kit.secondaryAction({ onClick: () => choose(selected()) }, 'Try again')] })
      case 'unsupported':
        return kit.banner({ tone: 'warning', title: () => messageOf(local.get()) })
      default:
        return kit.banner({ icon: 'spinner', title: 'Starting…' })
    }
  }

  const options = modelIds.map(value => {
    const { name, detail, bytes: size } = models[value]
    return { value, label: name, mark: <span className="text-xs text-neutral-500">{detail} · Q8 · {bytes(size)}</span> }
  })
  return kit.pageSection({ title: 'Speech model' }, kit.choiceList(options, selected, choose, 'Speech model'), <Watch source={status}>{view}</Watch>)
}

export { localStatus }
