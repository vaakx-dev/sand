import { afterTyping } from '@sand/composer/contract'
import type { JoinRequest, PairSettled } from '@sand/devices-contract'
import { lazySheetSlot } from '@sand/ui-shell/contract'
import { derive, effect, sig, untrack } from '@sand/reactive'
import type { Ui } from '../ui'

const outcomeVerb = { approved: 'allowed', denied: 'denied' } as const

const elsewhereText = (ui: Ui, settled: PairSettled, request: JoinRequest) => {
  if (settled.outcome === 'expired') return undefined
  const by = settled.by ? ui.data.nameOf(settled.by) : 'Another device'
  return `${by} ${outcomeVerb[settled.outcome]} ${request.name}`
}

export const approvals = (ui: Ui, adding: () => boolean) => {
  const prompt = lazySheetSlot(ui.ctx, () => import('./prompt'))
  const landing = lazySheetSlot(ui.ctx, () => import('./landing'))
  const later = sig(new Set<string>())
  const approval = ui.data.changes.read(() => ui.ctx.pcs.approval())
  const paired = derive(() => ui.data.paired.get().phase === 'paired')

  const closeLanding = () => {
    landing.close()
    ui.ctx.pcs.dismissApproval()
  }

  const current = derive(() => {
    if (!paired.get() || adding() || approval.get()) return undefined
    const request = ui.data.requests.live(Date.now()).find(request => !later.get().has(request.id))
    if (!request) return undefined
    return request.expires > ui.data.now.get() ? request.id : undefined
  })

  effect(() => {
    const id = current.get()
    return untrack(() => {
      prompt.close()
      const request = id ? ui.data.requests.get(id) : undefined
      if (request)
        return afterTyping(ui.ctx, () =>
          prompt.open(({ approvePrompt }) => approvePrompt(ui, request, () => later.update(all => new Set([...all, request.id])))),
        )
    })
  })

  effect(() => {
    const id = approval.get()
    const show = paired.get()
    untrack(() => (id && show ? landing.open(({ approveLanding }) => approveLanding(ui, id, closeLanding)) : landing.close()))
  })

  effect(() =>
    ui.data.requests.onSettled((settled, request) => {
      if (approval.get() === settled.id) closeLanding()
      if (!request || ui.data.requests.decidedHere(settled.id)) return
      const text = elsewhereText(ui, settled, request)
      if (text) ui.toasts.show({ tone: 'success', title: text })
    }),
  )
}
