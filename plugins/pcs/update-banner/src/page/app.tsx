import { When, reactView } from '@sand/web-client/web/contract'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { AppUpdate } from '../app/update'
import { appItem } from './items'

const appTitle = ({ offer }: AppUpdate) => (offer.get() ? 'A newer app is ready' : 'The app is up to date')

const appDetail = ({ install }: AppUpdate) => {
  const state = install.get()
  return state.step === 'downloading' ? `Downloading ${Math.round(state.fraction * 100)}%` : ''
}

const failure = ({ install }: AppUpdate) => {
  const state = install.get()
  return state.step === 'failed' ? state.reason : ''
}

const appSection = (kit: Kit, update: AppUpdate) => {
  const { errorState, primaryAction, settingsRow, settingsSection } = kit
  const downloading = () => update.install.get().step === 'downloading'
  return settingsSection(
    { ...settingMark(appItem.id), title: 'This app' },
    settingsRow(
      { title: () => appTitle(update), detail: () => appDetail(update) },
      reactView(
        <When source={() => !!update.offer.get()}>{() => primaryAction({ size: 'sm', disabled: downloading, onClick: update.start }, 'Update app')}</When>,
      ),
    ),
    reactView(<When source={() => !!failure(update)}>{() => errorState({ text: () => failure(update) })}</When>),
  )
}

export { appSection }
