import { lazySheetSlot } from '@sand/ui-shell/contract'
import type { kit } from '@sand/ui-kit/contract'
import type { Context } from 'drydock'
import type { LoginControl } from '../state'
import type { Step } from './steps'

const loadSheet = () => import('./sheet')

export const addAccount = (ctx: Context<{ kit: typeof kit }>, control: LoginControl) => {
  const sheet = lazySheetSlot(ctx, loadSheet)
  return {
    open: (step?: Step) => sheet.open(({ addSheet }) => addSheet(ctx.kit, control, sheet.close, step)),
    prefetch: sheet.prefetch,
  }
}

export type AddAccount = ReturnType<typeof addAccount>
