import { reactView } from '@sand/device-screen/web'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { CopyBox, Empty } from '../shared/parts'
import { clockWords } from '../shared/time'
import type { Ui } from '../ui'

export const commandSheet = (ui: Ui, install: string, close: () => void): SheetSpec => {
  const grant = ui.data.installs.grants.get().find(entry => entry.id === install)
  return {
    label: 'Install command',
    title: 'Install sand on a new PC',
    onClose: close,
    body: () =>
      reactView(
        grant ? (
          <>
            <p>Run this on the new PC</p>
            <CopyBox text={grant.command} />
            <p>It works once, until {clockWords(grant.expires)}. Progress shows in your PCs list.</p>
          </>
        ) : (
          <Empty>This command is no longer here. Make a new one with Add a PC.</Empty>
        ),
      ),
  }
}
