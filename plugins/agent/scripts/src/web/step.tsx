import { slot, reactView } from '@sand/web-client/web/contract'
import { plural } from '@sand/util'
import type { ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive } from '@sand/reactive'
import type { ScriptRun } from '../contract'
import { callViews } from './calls'

interface StepParts {
  kit: Kit
  views: ToolViews
  run(tool: ToolView): ScriptRun | undefined
}

const codeView = ({ codeBlock, fold }: Kit, code: string) => fold({ lines: code.split('\n').length, chars: code.length }, codeBlock({}, code))

const outputView = (views: ToolViews, tool: ToolView) =>
  tool.result && views.outputText(views.resultText(tool.result) || 'No output', Boolean(tool.result.isError))

const scriptStep = ({ kit, views, run }: StepParts): ToolRenderer => {
  const codeOf = (tool: ToolView) => views.field(tool.call.input, 'code')
  return {
    icon: 'file-code',
    verb: 'Ran script',
    activeVerb: 'Running script',
    label: tool => views.field(tool.call.input, 'title'),
    meta: tool => {
      const count = run(tool)?.calls.length
      return count ? plural(count, 'call') : ''
    },
    copy: codeOf,
    body: tool =>
      reactView(
        <div className="flex min-w-0 flex-col gap-2">
          {slot(codeView(kit, codeOf(tool)))}
          {slot(views.steps(derive(() => callViews(run(tool))) as unknown as Parameters<ToolViews['steps']>[0], tool.thread))}
          {slot(outputView(views, tool))}
        </div>,
      ),
  }
}

export { scriptStep }
