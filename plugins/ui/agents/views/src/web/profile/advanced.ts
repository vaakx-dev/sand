import { agentUpdatePatch, type AgentSummary, type AgentUpdatePatch, type ChosenComputer, type Computer } from '@sand/agents/contract'
import { pcs } from '@sand/devices-contract'
import { pageZod } from '@sand/host-hub/contract'
import { dollars } from '@sand/util'
import { div, dynamicChild, sig, span } from '@vaakx-dev/vrui'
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

function computerRow(parts: Parts, agent: AgentRef, save: (patch: AgentUpdatePatch) => void) {
  const { kit } = parts.ctx
  const pick = (close: () => void, computer: ChosenComputer) => () => {
    close()
    if (computer !== agent()?.computer) save({ computer })
  }
  return kit.settingsRow(
    { title: 'Computer', detail: 'What its computer tools use when it names none' },
    kit.dropdown({
      placement: 'below-right',
      trigger: press =>
        kit.pickerButton({ ...press, 'aria-label': 'Computer', field: true }, () => computerLabel(computerChoices(parts), agent()?.computer)),
      items: close =>
        computerChoices(parts).map(choice =>
          kit.choiceItem({ selected: () => agent()?.computer === choice.value, onClick: pick(close, choice.value) }, span({ class: 'flex-1 truncate' }, choice.label)),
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

function limitRow(parts: Parts, agent: AgentRef, save: (patch: AgentUpdatePatch) => void) {
  const { kit } = parts.ctx
  const draft = sig(shownLimit(agent()?.budget))
  const commit = async () => {
    const budget = limitOf(draft.get())
    const valid = agentUpdatePatch(await pageZod()).safeParse({ budget }).success
    if (budget !== (agent()?.budget ?? null) && valid) save({ budget })
    else draft.set(shownLimit(agent()?.budget))
  }
  return kit.settingsRow(
    { title: 'Monthly limit', detail: span({ class: 'ui-metric' }, () => spentLine(agent())) },
    div(
      { class: 'flex items-center gap-1 text-sm text-neutral-400' },
      span({}, '$'),
      kit.textInput({
        bindValue: draft,
        inputMode: 'decimal',
        placeholder: 'No limit',
        'aria-label': 'Monthly limit in dollars',
        class: 'ui-metric w-24',
        onChange: () => void commit(),
      }),
    ),
  )
}

function advancedBlock(parts: Parts, id: string, agent: AgentRef) {
  const save = saveAgent(parts, id)
  return dynamicChild(parts.advanced, on =>
    on
      ? div(
          { class: 'flex min-w-0 flex-col gap-2' },
          div({ class: 'ui-section-head text-neutral-400' }, 'Advanced'),
          div(
            { class: 'flex min-w-0 flex-col' },
            computerRow(parts, agent, save),
            limitRow(parts, agent, save),
          ),
        )
      : null,
  )
}

export { advancedBlock }
