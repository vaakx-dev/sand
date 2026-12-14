import { type DomContent as Child, slot, reactView } from '@sand/web-client/web/contract'
import type { Kit, Surface } from '@sand/ui-kit/contract'
import { clock, keys, sig, untrack, type Sig } from '@sand/reactive'
import { loginFinish, type LoginAccount, type LoginPending } from '../../contract'
import { planName } from '../names'
import { hostOf, openLink, problem, whileBusy } from '../parts'
import type { LoginControl } from '../state'

type Paste = Extract<LoginPending, { kind: 'paste' }>
type Device = Extract<LoginPending, { kind: 'device' }>
type Busy = Sig<boolean>

type Phase = 'starting' | 'conflict' | 'paste' | 'device' | 'browser' | 'error'

export interface SignInActions {
  keep(): void
  anyway(): void
  retry(): void
}

export const phaseOf = (account: LoginAccount | undefined): Phase => {
  if (account?.conflict) return 'conflict'
  if (account?.pending) return account.pending.kind
  return account?.error ? 'error' : 'starting'
}

const step = ({ countMark, secondaryText }: Kit, number: number, text: string, ...extra: Child[]) =>
  reactView(
    <div className="flex items-center gap-3">
      {slot(countMark(number))}
      <div className="min-w-0 flex-1">{slot(secondaryText(text))}</div>
      {slot(extra)}
    </div>,
  )

const conflictView = ({ banner, primaryAction, secondaryAction, sheetStep }: Kit, account: LoginAccount, actionsFor: SignInActions, busy: Busy) => {
  const pc = account.conflict?.pc ?? 'Another PC'
  return sheetStep(
    banner({
      tone: 'warning',
      title: `${pc} already shares a ${planName(account)} account with this PC.`,
      detail: 'A second sign-in to the same account would keep logging the other one out.',
    }),
    secondaryAction({ disabled: () => busy.get(), onClick: actionsFor.anyway }, 'Sign in here anyway'),
    primaryAction({ disabled: () => busy.get(), onClick: actionsFor.keep }, `Keep using ${pc}'s`),
  )
}

const pasteView = (
  kit: Kit,
  kind: string,
  account: () => LoginAccount | undefined,
  pending: Paste,
  control: LoginControl,
  busy: Busy,
  surface: Surface,
) => {
  const { copyButton, primaryAction, sheetStep, textInput } = kit
  const code = sig('')
  const ready = () => !busy.get() && !!code.get().trim()
  const submit = () => {
    if (ready()) void whileBusy(busy, () => control.run(loginFinish, { account: kind, code: code.get().trim() }))
  }
  return sheetStep(
    [
      step(kit, 1, 'Open the link in the browser signed in to the account you want', openLink(kit, pending.url)),
      step(kit, 2, 'Paste the code it shows'),
      textInput({
        placeholder: `Code from ${hostOf(pending.url)}`,
        'aria-label': 'Sign-in code',
        bindValue: code,
        onKeyDown: keys({ Enter: submit }),
      }),
      problem(kit, () => account()?.error ?? ''),
    ],
    copyButton({ text: () => pending.url, label: 'Copy link', size: 'md', surface }),
    primaryAction({ disabled: () => !ready(), onClick: submit }, 'Sign in'),
  )
}

const countdown = (expires: number) => {
  const now = clock()
  return () => {
    const seconds = Math.max(0, Math.round((expires - now.get()) / 1000))
    if (!seconds) return 'The code expired. Close this and start again.'
    return `Waiting… ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`
  }
}

const deviceView = (kit: Kit, pending: Device) => {
  const { deviceCode, sheetStep, sheetText, waitingLine } = kit
  return sheetStep([
    sheetText('Open the link on any device and enter this code.'),
    deviceCode(pending.code),
    reactView(
      <div className="flex flex-wrap items-center justify-between gap-3">
        {slot(openLink(kit, pending.url))}
        {slot(waitingLine(countdown(pending.expires)))}
      </div>,
    ),
  ])
}

const browserView = (kit: Kit, account: LoginAccount, url: string) => {
  const { sheetStep, sheetText, waitingLine } = kit
  return sheetStep([
    sheetText(`Finish signing in to ${account.app?.name ?? planName(account)} in your browser. This page updates by itself when you're done.`),
    reactView(
      <div className="flex flex-wrap items-center justify-between gap-3">
        {slot(openLink(kit, url))}
        {slot(waitingLine('Waiting…'))}
      </div>,
    ),
  ])
}

const errorView = ({ errorText, primaryAction, sheetStep }: Kit, account: LoginAccount, actionsFor: SignInActions, busy: Busy) =>
  sheetStep(errorText(account.error ?? "Couldn't sign in. Try again."), primaryAction({ disabled: () => busy.get(), onClick: actionsFor.retry }, 'Retry'))

export const signInView = (kit: Kit, kind: string, phase: Phase, control: LoginControl, actionsFor: SignInActions, busy: Busy, surface: Surface) => {
  const { loadingState, sheetStep } = kit
  const account = () => control.account(kind)
  const current = untrack(account)
  if (phase === 'conflict' && current) return conflictView(kit, current, actionsFor, busy)
  if (current?.pending?.kind === 'paste') return pasteView(kit, kind, account, current.pending, control, busy, surface)
  if (current?.pending?.kind === 'device') return deviceView(kit, current.pending)
  if (current?.pending?.kind === 'browser') return browserView(kit, current, current.pending.url)
  if (phase === 'error' && current) return errorView(kit, current, actionsFor, busy)
  return sheetStep(loadingState({ flush: true, text: 'Starting…' }))
}
