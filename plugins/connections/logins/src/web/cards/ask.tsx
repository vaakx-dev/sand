import { afterTyping } from '@sand/composer/contract'
import { pcHello, type wire as wireService } from '@sand/devices-contract'
import { joinDisposers } from '@sand/util'
import { reactView } from '@sand/device-screen/web'
import { sig, useSignal, type Sig } from '@sand/reactive'
import { Icon } from '@sand/ui'
import { KeyRound, Shield, Globe } from 'lucide'
import { useEffect, useState, type ReactNode } from 'react'
import type { Context } from 'drydock'
import { askWaiting, type AskAnswer, type AskStatus } from '../../contract'

export type CardContext = Context<{ wire: typeof wireService }>

export interface Target {
  session: string
  id: string
}

const statusText: Record<AskStatus, string> = {
  saved: 'saved as a login',
  held: 'held for one use, not saved',
  filled: 'code sent',
  approved: 'approved in the app',
  declined: 'declined',
  timed_out: 'not answered in time',
  cancelled: 'cancelled',
}

export const answerBook = () => {
  const book = new Map<string, Sig<AskStatus | undefined>>()
  const of = (id: string) => {
    const found = book.get(id) ?? sig<AskStatus | undefined>(undefined)
    book.set(id, found)
    return found
  }
  const record = ({ id, status }: AskAnswer) => of(id).set(status)
  return { of, record }
}

export type AnswerBook = ReturnType<typeof answerBook>

function Answer({ book, answer }: { book: AnswerBook; answer: AskAnswer }) {
  useEffect(() => {
    book.record(answer)
  }, [book, answer])
  return null
}
export const recordAnswer = (book: AnswerBook, answer: AskAnswer) => reactView(<Answer book={book} answer={answer} />)

const icons = { key: KeyRound, shield: Shield, globe: Globe }
interface Head {
  glyph: keyof typeof icons
  label: string
  reason: string
  site?: string
}
export function CardHead({ glyph, label, reason, site }: Head) {
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <Icon node={icons[glyph]} size={14} />
        <h2 className="ui-section-head min-w-0 text-neutral-400">{label}</h2>
        {site && <span className="text-xs text-neutral-400">{site}</span>}
      </div>
      <div className="whitespace-pre-wrap wrap-anywhere text-neutral-400">{reason}</div>
    </>
  )
}
interface Props extends Head {
  ctx: CardContext
  answer: Sig<AskStatus | undefined>
  target: Target
  children: ReactNode
}
export function AskCard({ ctx, answer, target, children, glyph, label, reason }: Props) {
  const status = useSignal(answer)
  const [held, setHeld] = useState(true)
  const [waiting, setWaiting] = useState<boolean>()
  useEffect(() => {
    if (status) return
    let latest = 0
    const check = () => {
      const request = ++latest
      void ctx.wire.call(askWaiting, { session: target.session }).then(
        found => {
          if (request === latest) setWaiting(found.some(asked => asked.id === target.id))
        },
        () => {},
      )
    }
    check()
    return joinDisposers(
      afterTyping(ctx, () => setHeld(false)),
      ctx.on(pcHello, check),
      () => {
        latest++
      },
    )
  }, [ctx, status, target])
  if (!status && (held || waiting === undefined)) return null
  if (!status && waiting) return children
  return (
    <div className="mb-3 flex items-center gap-2 px-2 text-xs text-neutral-400" title={reason}>
      <Icon node={icons[glyph]} size={14} />
      {label} · {statusText[status ?? 'cancelled']}
    </div>
  )
}
