import type { OpenState, Step } from '../contract'
import type { Kit } from '@sand/ui-kit/contract'
import { Rows } from '@sand/web-client/web/contract'
import { untrack, type Derive, type Sig } from '@sand/reactive'
import { row, type RowContext, type RowMaker } from './row'
import { thinkingStep } from './thinking'
import { toolStep } from '../tools/step'

type ThinkingStep = Extract<Step, { kind: 'thinking' }>

const thinkingView = (kit: Kit, step: Derive<ThinkingStep>, state: OpenState & { item: string }) =>
  thinkingStep(kit, { streaming: step.map(value => value.streaming), text: step.map(value => value.text), ...state })

const stepView = (step: Sig<Step>, context: RowContext) => {
  const first = untrack(() => step.get())
  const state = context.states.get(first.key)
  if (first.kind === 'thinking')
    return thinkingView(
      context.kit,
      step.map(value => (value.kind === 'thinking' ? value : first)),
      { ...state, item: first.key },
    )
  const { kit, registry, menu, cwd, fileOpener } = context
  return toolStep(
    kit,
    step.map(value => (value.kind === 'tool' ? value.tool : first.tool)),
    { renderer: registry.toolRenderer, version: registry.version, ...state, menu, fileOpener },
    cwd,
  )
}

export const toolsRow: RowMaker<'tools'> = (item, context) =>
  row(`tools:${item.key}`, item, data => (
    <div className="chat-row flex flex-col">
      <Rows<Step> items={data.map(value => value.steps)} identify={step => `${step.kind}:${step.key}`}>
        {step => stepView(step, context)}
      </Rows>
    </div>
  ))
