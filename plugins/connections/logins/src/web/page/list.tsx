import { settingMark } from '@sand/settings/contract'
import { DeviceSection, reactView } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Icon } from '@sand/ui'
import { Globe, KeyRound, ChevronRight } from 'lucide'
import type { Login } from '../../contract'
import { AddSection, type AddParts } from './add'
import { placeOf } from './managers/catalog'
import { ManagersSection } from './managers/section'

export interface ListParts extends AddParts {
  open(login: string): void
}

const counted = (count: number, one: string) => (count ? `${count} ${one}${count === 1 ? '' : 's'}` : '')

const summaryOf = (login: Login) => {
  const users = [counted(login.bots.length, 'bot'), counted(login.threads.length, 'thread')].filter(Boolean).join(', ')
  return [login.site ?? 'Key', `in ${placeOf(login.source)}`, users || 'No one can use it yet', login.ask ? 'asks every time' : ''].filter(Boolean).join(' · ')
}

function List(parts: ListParts) {
  const state = useSignal(parts.model.state)
  if (!state) return <div role="status">Loading…</div>
  const logins = state.logins.toSorted((a, b) => a.name.localeCompare(b.name))
  return (
    <div className="flex flex-col gap-6">
      <DeviceSection title="Saved" {...settingMark('saved')}>
        {logins.map(login => (
          <button type="button" key={login.id} className="ui-settings-row flex items-center text-left" onClick={() => parts.open(login.id)}>
            <Icon node={login.kind === 'website' ? Globe : KeyRound} />
            <span className="ui-settings-label flex flex-col">
              <span className="ui-settings-title">{login.name}</span>
              <span className="ui-settings-desc">{summaryOf(login)}</span>
            </span>
            <Icon node={ChevronRight} size={14} />
          </button>
        ))}
        {!logins.length && <p className="p-3 text-xs text-neutral-400">No logins yet.</p>}
      </DeviceSection>
      <AddSection {...parts} />
      <ManagersSection model={parts.model} />
    </div>
  )
}
export const listPage = (parts: ListParts) => reactView(<List {...parts} />)
