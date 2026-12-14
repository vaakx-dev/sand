import { reactView, slot, Watch } from '@sand/web-client/web/contract'
import { agentUpdatePatch, type AgentSummary, type ChosenComputer, type Computer } from '@sand/agents/contract'
import { pcs } from '@sand/devices-contract'
import { pageZod } from '@sand/host-hub/contract'
import { dollars } from '@sand/util'
import { sig } from '@sand/reactive'
import { saveAgent, type Parts } from '../parts'

type AgentRef = () => AgentSummary | undefined

interface ComputerChoice {
  value: ChosenComputer
  label: string
}

const UNSET_LABEL = 'This PC, from its first message'

function computerChoices(parts: Parts): ComputerChoice[] {
  return [
    { value: 'own', label: 'Browser' },
    { value: 'this-pc', label: 'This PC' },
    ...(parts.ctx.get(pcs)?.list() ?? []).filter(pc => !pc.home).map(pc => ({ value: `pc:${pc.id}` as const, label: pc.name })),
  ]
}

function computerLabel(choices: ComputerChoice[], computer: Computer | undefined) {
  if (computer === 'none') return UNSET_LABEL
  return choices.find(choice => choice.value === computer)?.label ?? 'Unknown PC'
}

interface AdvancedDraft {
  computer(): Computer
  setComputer(next: ChosenComputer): void
  budget(): number | null
  setBudget(next: number | null): void
}

function computerRow(parts: Parts, value: () => Computer, onPick: (computer: ChosenComputer) => void) {
  const { kit } = parts.ctx
  const pick = (close: () => void, computer: ChosenComputer) => () => {
    close()
    if (computer !== value()) onPick(computer)
  }
  return kit.settingsRow(
    { title: 'Computer', detail: 'What its computer tools use when it names none' },
    kit.dropdown({
      placement: 'below-right',
      trigger: press => kit.pickerButton({ ...press, 'aria-label': 'Computer', field: true }, () => computerLabel(computerChoices(parts), value())),
      items: close =>
        computerChoices(parts).map(choice =>
          kit.choiceItem(
            { selected: () => value() === choice.value, onClick: pick(close, choice.value) },
            reactView(<span className="flex-1 truncate">{slot(choice.label)}</span>),
          ),
        ),
    }),
  )
}

function shownLimit(budget: number | null | undefined) {
  return budget == null ? '' : String(budget)
}

function limitOf(text: string) {
  const value = text.trim().replace(/^\$/, '')
  return value ? Number(value) : null
}

function spentLine(agent: AgentSummary | undefined) {
  const month = new Date().toLocaleDateString('en', { month: 'long' })
  return `${dollars(agent?.spent ?? 0)} spent in ${month}. API use only; plan usage doesn't count.`
}

function limitRow(parts: Parts, agent: AgentRef, current: () => number | null, onLimit: (budget: number | null) => void) {
  const { kit } = parts.ctx
  const draft = sig(shownLimit(current()))
  const commit = async () => {
    const budget = limitOf(draft.get())
    const valid = agentUpdatePatch(await pageZod()).safeParse({ budget }).success
    if (budget !== current() && valid) onLimit(budget)
    else draft.set(shownLimit(current()))
  }
  return kit.settingsRow(
    { title: 'Monthly limit', detail: reactView(<span className="ui-metric">{slot(() => spentLine(agent()))}</span>) },
    reactView(
      <div className="flex items-center gap-1 text-sm text-neutral-400">
        <span>{'$'}</span>
        {slot(
          kit.textInput({
            bindValue: draft,
            inputMode: 'decimal',
            placeholder: 'No limit',
            'aria-label': 'Monthly limit in dollars',
            class: 'ui-metric w-24',
            onChange: () => void commit(),
          }),
        )}
      </div>,
    ),
  )
}

function advancedBlock(parts: Parts, id: string, agent: AgentRef, draft?: AdvancedDraft) {
  const save = saveAgent(parts, id)
  const computer = draft?.computer ?? (() => agent()?.computer ?? 'none')
  const setComputer = draft?.setComputer ?? (next => save({ computer: next }))
  const budget = draft?.budget ?? (() => agent()?.budget ?? null)
  const setBudget = draft?.setBudget ?? (next => save({ budget: next }))
  return (
    <Watch source={parts.advanced}>
      {on =>
        on ? (
          <div className="flex min-w-0 flex-col gap-2">
            <div className="ui-section-head text-neutral-400">Advanced</div>
            <div className="flex min-w-0 flex-col">
              {slot(computerRow(parts, computer, setComputer))}
              {slot(limitRow(parts, agent, budget, setBudget))}
            </div>
          </div>
        ) : null
      }
    </Watch>
  )
}

export { advancedBlock }
