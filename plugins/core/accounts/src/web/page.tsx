import { Watch } from '@sand/web-client/web/contract'
import type { Context } from 'drydock'
import type { Kit, kit } from '@sand/ui-kit/contract'
import type { RowActions } from './account-menu'
import type { AddAccount } from './add/account'
import { localSection } from './local'
import { planSheets, type PlanSheets } from './plan'
import { remoteSection } from './remote'
import type { LoginControl } from './state'

interface PageParts {
  control: LoginControl
  add: AddAccount
  actions: RowActions
  plans: PlanSheets
}

const sections = (kit: Kit, { control, add, actions, plans }: PageParts) => (
  <div className="flex flex-col gap-6">
    {localSection(kit, { control, actions, plans, add: () => add.open() })}
    {remoteSection(kit, control)}
  </div>
)

export const accountsPage = (ctx: Context<{ kit: typeof kit }>, parts: Omit<PageParts, 'plans'>) => {
  const plans = planSheets(ctx, parts)
  return () => accountList(ctx.kit, { ...parts, plans })
}

const accountList = (kit: Kit, parts: PageParts) => {
  const { errorState } = kit
  const { control } = parts
  void control.load()
  return (
    <Watch source={control.unavailable}>
      {message => (message ? errorState({ text: `Couldn't load your accounts: ${message}`, retry: () => void control.load() }) : sections(kit, parts))}
    </Watch>
  )
}
