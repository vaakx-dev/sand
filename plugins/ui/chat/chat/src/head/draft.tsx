import { useSignal, type Pulse } from '@sand/reactive'
import { DomNode } from '@sand/ui'
import { useMemo } from 'react'
import type { ChatContext } from '../context'
import { draftPlaces } from '../contract'

export function DraftHead({ ctx, changes }: { ctx: ChatContext; changes: Pulse }) {
  useSignal(changes.version)
  const draft = ctx.threads.drafting()
  const project = draft && ctx.projects.shown({ path: draft.cwd, device: draft.device })
  const name = project?.name ?? ''
  const icon = project?.icon
  const avatar = useMemo(() => ctx.kit.projectIcon(name, icon), [ctx, name, icon])
  const arrow = useMemo(() => ctx.kit.icon('down', 'xs'), [ctx])
  if (!draft) return null
  return (
    <button
      type="button"
      title="Change the project"
      aria-haspopup="dialog"
      className="ui-control inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-2 px-2 text-sm text-neutral-100 transition-all duration-100 hover:bg-neutral-800 aria-expanded:bg-neutral-800"
      onClick={() => ctx.get(draftPlaces)?.choose(draft.id)}
    >
      <span className="inline-flex shrink-0 text-neutral-400"><DomNode node={avatar} /></span>
      <span className="min-w-0 truncate text-left">{name}</span>
      <span className="inline-flex shrink-0 text-neutral-500"><DomNode node={arrow} /></span>
    </button>
  )
}
