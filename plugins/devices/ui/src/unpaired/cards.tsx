import type { JoinTicket, PagePairing } from '@sand/devices-contract'
import { Button } from '@sand/ui'
import type { ReactNode } from 'react'
import { pinCode } from '../shared/pin'
import { dateWords } from '../shared/time'
import type { Ui } from '../ui'
import { PasteLink } from './paste'

export interface CardParts {
  ui: Ui
  pc: () => string
  ask(): void
  asking: () => boolean
}

const titled = (parts: CardParts, title: string, children: ReactNode, ask = false, paste = false) => (
  <div className="flex flex-col gap-6 wrap-anywhere">
    <div className="flex flex-col gap-1">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-neutral-400">{parts.pc()}</p>
    </div>
    {children}
    {ask && (
      <div>
        <Button variant="primary" disabled={parts.asking()} onClick={parts.ask}>
          Ask to join
        </Button>
      </div>
    )}
    {paste && <PasteLink />}
  </div>
)
export const waitingCard = (parts: CardParts, ticket: JoinTicket) => {
  const approve = ticket.approve[0]?.url
  return titled(
    parts,
    'This browser isn’t paired yet',
    <>
      <div className="flex flex-wrap items-center gap-6">
        <div className="flex min-w-48 flex-1 flex-col gap-3">
          <p>Tap Allow on any phone or browser that already uses sand. It will show this code:</p>
          {pinCode(ticket.code, 'sm')}
          <p>Waiting for Allow…</p>
        </div>
        {approve && (
          <div className="mx-auto flex w-48 flex-col items-center gap-2 text-center">
            {parts.ui.qr(approve, 'md')}
            <p>Scan with your phone to allow this browser</p>
          </div>
        )}
      </div>
      <p>
        At {parts.pc()} you can also run <code>sand devices approve {ticket.code}</code>
      </p>
    </>,
    false,
    true,
  )
}
export const removedCard = (parts: CardParts, state: Extract<PagePairing, { phase: 'removed' }>) =>
  titled(
    parts,
    'This browser was removed',
    `${state.by ?? 'Someone'} removed it${state.at ? ` on ${dateWords(state.at)}` : ''}. To use sand here again, ask to join. Someone has to tap Allow.`,
    true,
    true,
  )
export const expiredCard = (parts: CardParts) =>
  titled(parts, 'This link has expired', 'Links work once, within 10 minutes. Ask to join instead, and tap Allow on a paired device.', true)
export const wrongKindCard = (parts: CardParts) =>
  titled(parts, 'That link is for a PC', 'Links for PCs don’t pair a browser. Ask to join instead, and tap Allow on a paired device.', true)
export const deniedCard = (parts: CardParts) =>
  titled(parts, 'Someone tapped Deny', 'This browser wasn’t allowed. Ask again if that was a mistake.', true, true)
export const failedCard = (parts: CardParts, error: string) =>
  titled(
    parts,
    'This browser isn’t paired yet',
    <p role="alert" className="text-danger-400">
      {error}
    </p>,
    true,
    true,
  )
export const busyCard = (parts: CardParts, text: string) => titled(parts, text, 'One moment…')
