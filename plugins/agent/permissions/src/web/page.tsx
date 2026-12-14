import { When, type DomContent as Child, slot, reactView, Watch, Rows } from '@sand/web-client/web/contract'
import type { AgentSummary } from '@sand/agents/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'
import { derive, sig, type Sig } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { DEFAULT_DEADLINE_MINUTES, type Decision, type Mode, modes, type PermissionSettings, type Rule } from '../contract'
import { ITEMS } from './items'
import { modeLabels } from './mode'

export interface PageParts {
  kit: Kit
  settings: Sig<PermissionSettings | undefined>
  bots(): AgentSummary[]
  setBot(bot: string, mode: Mode): void
  setDeadline(minutes: number): void
  removeRule(id: string): void
}

const DEADLINES = [5, 15, 30, 60, 120]

const DEFAULT_BOT_MODE: Mode = 'off'

const outcomes: Record<Decision['outcome'], string> = {
  waiting: 'Waiting on you',
  allowed: 'Allowed',
  denied: 'Denied',
  expired: 'Timed out',
  cancelled: 'Cancelled',
}

const deciders: Record<NonNullable<Decision['by']>, string> = {
  default: 'by default',
  rule: 'by a saved rule',
  owner: 'by you',
  auto: 'by auto',
  grant: 'by your late answer',
  lead: 'by its Project Lead',
}

const decisionDetail = ({ outcome, by, title }: Decision) => `${outcomes[outcome]}${by ? ` ${deciders[by]}` : ''} · ${title}`

const ruleWhere = ({ title }: Rule) => title

const withDefault = (label: string, isDefault: boolean) => (isDefault ? `${label} (default)` : label)

const oneLine = (text: Child) => reactView(<span className="block truncate">{slot(text)}</span>)

const deadlineRow = ({ kit, setDeadline }: PageParts, settings: Sig<PermissionSettings | undefined>) => {
  const minutes = () => settings.get()?.deadlineMinutes
  return kit.settingsRow(
    {
      ...settingMark(ITEMS.deadline.id),
      title: 'Deny unanswered questions after',
      reset: { changed: () => minutes() !== DEFAULT_DEADLINE_MINUTES, run: () => setDeadline(DEFAULT_DEADLINE_MINUTES) },
    },
    kit.segmented(
      DEADLINES.map(value => ({ value, label: withDefault(`${value} min`, value === DEFAULT_DEADLINE_MINUTES) })),
      minutes,
      setDeadline,
      { label: ITEMS.deadline.label },
    ),
  )
}

const botRow = ({ kit, setBot }: PageParts, settings: Sig<PermissionSettings | undefined>, bot: Sig<AgentSummary>) => {
  const mode = () => settings.get()?.modes.find(entry => entry.id === bot.get().id)?.mode ?? DEFAULT_BOT_MODE
  return kit.settingsRow(
    {
      lead: kit.botFace(bot.get().id, bot.get().color, 16),
      title: () => bot.get().name || 'New bot',
      reset: { changed: () => mode() !== DEFAULT_BOT_MODE, run: () => setBot(bot.get().id, DEFAULT_BOT_MODE) },
    },
    kit.segmented(
      modes.map(value => ({ value, label: withDefault(modeLabels[value], value === DEFAULT_BOT_MODE) })),
      mode,
      value => setBot(bot.get().id, value),
      { label: 'Permissions' },
    ),
  )
}

const ruleRow = ({ kit, removeRule }: PageParts, rule: Sig<Rule>) =>
  kit.settingsRow(
    { title: () => `Always allow ${rule.get().tool}`, detail: () => ruleWhere(rule.get()) },
    kit.iconButton(
      { size: 'sm', surface: 'group', title: 'Remove', 'aria-label': 'Remove', onClick: () => removeRule(rule.get().id) },
      kit.icon('trash', 'sm'),
    ),
  )

const decisionFull = ({ summary, reason }: Decision) =>
  reactView(
    <div className="flex min-w-0 flex-col gap-1 pb-3 text-sm wrap-anywhere text-neutral-400">
      <span className="font-mono text-neutral-100">{tildeHome(summary)}</span>
      {slot(reason ? <span>{slot(reason)}</span> : null)}
    </div>,
  )

const decisionRow = ({ kit }: PageParts, decision: Sig<Decision>) => {
  const open = sig(false)
  return reactView(
    <div className="flex min-w-0 flex-col">
      {slot(
        kit.settingsRow({
          title: oneLine(() => `${decision.get().tool}: ${tildeHome(decision.get().summary)}`),
          detail: oneLine(() => decisionDetail(decision.get())),
          onOpen: () => open.set(!open.get()),
        }),
      )}
      <When source={open}>{() => decisionFull(decision.get())}</When>
    </div>,
  )
}

const loaded = (parts: PageParts, settings: Sig<PermissionSettings | undefined>) => {
  const { kit } = parts
  const bots = derive(() => parts.bots())
  const rules = derive(() => settings.get()?.rules ?? [])
  const decisions = derive(() => settings.get()?.decisions ?? [])
  return reactView(
    <div className="flex flex-col gap-6">
      {slot(kit.settingsSection({}, deadlineRow(parts, settings)))}
      <When source={() => bots.get().length > 0}>
        {() =>
          kit.settingsSection(
            { ...settingMark(ITEMS.bots.id), title: 'Bots' },
            reactView(
              <Rows items={bots} identify={bot => bot.id}>
                {bot => botRow(parts, settings, bot)}
              </Rows>,
            ),
          )
        }
      </When>
      {slot(
        kit.settingsSection(
          { ...settingMark(ITEMS.rules.id), title: ITEMS.rules.label },
          reactView(
            <Rows items={rules} identify={rule => rule.id}>
              {rule => ruleRow(parts, rule)}
            </Rows>,
          ),
          reactView(<When source={() => !rules.get().length}>{() => kit.emptyState({ text: 'None' })}</When>),
        ),
      )}
      <When source={() => decisions.get().length > 0}>
        {() =>
          kit.settingsSection(
            { ...settingMark(ITEMS.decisions.id), title: ITEMS.decisions.label },
            reactView(
              <Rows items={decisions} identify={decision => decision.id}>
                {decision => decisionRow(parts, decision)}
              </Rows>,
            ),
          )
        }
      </When>
    </div>,
  )
}

export const permissionsPage = (parts: PageParts) =>
  reactView(
    <div className="flex flex-col gap-6">
      <Watch source={parts.settings.map(value => value === undefined)}>
        {loading => (loading ? parts.kit.loadingState() : loaded(parts, parts.settings))}
      </Watch>
    </div>,
  )
