import { plural } from '@sand/util'
import type { ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, sig } from '@sand/reactive'
import { useEffect, useMemo } from 'react'
import type { ScriptRun } from '../contract'
import { callViews } from './calls'

interface StepParts {
  kit: Kit
  views: ToolViews
  run(tool: ToolView): ScriptRun | undefined
  expand(tool: ToolView): Promise<ScriptRun | undefined>
}

const codeView = ({ codeBlock, fold }: Kit, code: string) => fold({ lines: code.split('\n').length, chars: code.length }, codeBlock({}, code))

const outputView = (views: ToolViews, tool: ToolView) =>
  tool.result && views.outputText(views.resultText(tool.result) || 'No output', Boolean(tool.result.isError))

const scriptStep = ({ kit, views, run, expand }: StepParts): ToolRenderer => {
  function Calls({ tool }: { tool: ToolView }) {
    const loaded = useMemo(() => sig<ScriptRun | undefined>(undefined), [tool])
    useEffect(() => {
      void expand(tool).then(value => loaded.set(value))
    }, [tool, loaded])
    return views.steps(derive(() => callViews(loaded.get() ?? run(tool))), tool.thread)
  }

  const codeOf = (tool: ToolView) => views.field(tool.call.input, 'code')
  return {
    icon: 'file-code',
    verb: 'Ran script',
    activeVerb: 'Running script',
    label: tool => views.field(tool.call.input, 'title'),
    meta: tool => {
      const shown = run(tool)
      const count = shown?.callCount ?? shown?.calls.length
      return count ? plural(count, 'call') : ''
    },
    copy: codeOf,
    body: tool => (
      <div className="flex min-w-0 flex-col gap-2">
        {codeView(kit, codeOf(tool))}
        <Calls tool={tool} />
        {outputView(views, tool)}
      </div>
    ),
  }
}

export { scriptStep }
