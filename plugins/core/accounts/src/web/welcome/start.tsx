import { Watch, reactView, slot } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive } from '@sand/reactive'
import { chooseStep } from '../add/choose'
import type { LoginControl } from '../state'
import type { WelcomeFlow } from './flow'

const signedInKey = (control: LoginControl) =>
  derive(() => JSON.stringify(control.state.get()?.accounts.map(account => [account.id, account.signedIn]) ?? []))

export const startView = (kit: Kit, model: WelcomeFlow, control: LoginControl) => {
  const { quietButton, setupColumn, setupHeading, setupNote, setupScreen } = kit
  return setupScreen(
    setupHeading('Sign in to start'),
    setupNote('sand runs on the AI plan or key you already have.'),
    setupColumn(reactView(<Watch source={signedInKey(control)}>{() => chooseStep(kit, control.state.get(), model.pick, 'page')}</Watch>)),
    quietButton({ size: 'sm', onClick: model.skip }, 'Skip for now'),
  )
}

export const addView = (kit: Kit, model: WelcomeFlow) => {
  const { quietButton, setupColumn, setupFooter, setupHeading, setupScreen } = kit
  return setupScreen(
    setupHeading(() => model.add.title.get()),
    setupColumn(reactView(<div className="-mx-4 flex flex-col">{slot(model.add.view(kit, 'page'))}</div>)),
    setupFooter(quietButton({ onClick: model.back }, 'Back')),
  )
}
