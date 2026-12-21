import { Rows, Watch } from '@sand/web-client/web/contract'
import { settingMark } from '@sand/settings/contract'
import type { Choice, Kit } from '@sand/ui-kit/contract'
import type { GroupState, ToolLoad } from '../contract'
import { sig, untrack, type Sig } from '@sand/reactive'
import { groupsItem } from './items'

export type Choose = (group: string, load: ToolLoad) => void

const loads: Choice<ToolLoad>[] = [
  { value: 'always', label: 'Always', title: 'Sent with every request' },
  { value: 'on-demand', label: 'On demand', title: 'The agent loads them with find_tools when a task needs them' },
  { value: 'off', label: 'Off', title: 'The agent never gets them' },
]

const countText = (group: GroupState) => (group.tools.length === 1 ? '1 tool' : `${group.tools.length} tools`)

const groupRow = ({ segmented, settingsRow, expandRow, rowDetail }: Kit, group: Sig<GroupState>, choose: Choose) => {
  const { name, label, load } = untrack(() => group.get())
  const open = sig(false)
  const row = settingsRow(
    {
      title: group.map(value => value.label),
      detail: group.map(countText),
      expanded: open,
      onOpen: open.toggle(),
      reset: { changed: () => group.get().chosen !== load, run: () => choose(name, load) },
    },
    segmented(
      loads,
      group.map(value => value.chosen),
      value => choose(name, value),
      { label: `How ${label} tools load` },
    ),
  )
  return expandRow({}, row, <Watch source={open}>{shown => shown && rowDetail(
    <Watch source={group}>{value => value.tools.map(tool => <code key={tool} className="text-xs wrap-anywhere text-neutral-300">{tool}</code>)}</Watch>,
  )}</Watch>)
}

const groupRows = (kit: Kit, groups: Sig<GroupState[] | undefined>, choose: Choose) =>
  kit.settingsSection(
    settingMark(groupsItem.id),
    <Rows<GroupState> items={groups.map(value => value ?? [])} identify={group => group.name}>
      {group => groupRow(kit, group, choose)}
    </Rows>,
  )

export const toolsPage = (kit: Kit, groups: Sig<GroupState[] | undefined>, choose: Choose, onMount?: () => (() => void) | void) => (
  <div className="flex flex-col gap-6" ref={node => (node ? onMount?.() : undefined)}>
    <Watch source={groups.map(value => value === undefined)}>{loading => (loading ? kit.loadingState() : groupRows(kit, groups, choose))}</Watch>
  </div>
)
