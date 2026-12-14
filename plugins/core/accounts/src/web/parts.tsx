import { When, reactView } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Sig } from '@sand/reactive'

export const problem = ({ errorText }: Kit, text: () => string) => reactView(<When source={() => !!text()}>{() => errorText(text)}</When>)

export const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return 'the sign-in page'
  }
}

export const openLink = ({ secondaryAction, openTab }: Kit, url: string, label = `Open ${hostOf(url)}`) =>
  secondaryAction({ size: 'sm', onClick: () => openTab(url) }, label)

export const whileBusy = async (busy: Sig<boolean>, work: () => Promise<void>) => {
  busy.set(true)
  try {
    await work()
  } finally {
    busy.set(false)
  }
}
