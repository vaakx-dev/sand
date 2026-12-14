import { reactView, When, type DomContent as Child } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { sig } from '@sand/reactive'
import { bannerRow } from '../dock/banner'

export interface ErrorBanner {
  text: string
  hint?: string
  retry?: () => void
  actions?: Child[]
  detail?: string
  dismiss(): void
}

const details = ({ codeBlock, quietButton, chevron }: Kit, detail: string) => {
  const open = sig(false)
  return {
    toggle: quietButton(
      { size: 'sm', surface: 'group', 'aria-expanded': () => String(open.get()), onClick: open.toggle() },
      'Details',
      chevron(() => open.get()),
    ),
    block: <When source={open}>{() => codeBlock({ copy: () => detail, class: 'max-h-40' }, detail)}</When>,
  }
}

export const errorBanner = (kit: Kit, { text, hint, retry, actions = [], detail, dismiss }: ErrorBanner) => {
  const more = detail ? details(kit, detail) : undefined
  const buttons = [...(retry ? [kit.secondaryAction({ size: 'sm', onClick: retry }, 'Retry')] : []), ...actions, ...(more ? [more.toggle] : [])]
  return bannerRow(kit.banner({ tone: 'danger', title: text, ...(hint && { detail: hint }), actions: buttons, dismiss }, ...(more ? [reactView(more.block)] : [])))
}
