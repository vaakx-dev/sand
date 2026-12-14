import type { ToolView, TruncatedAt } from '../contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural, tildeHome } from '@sand/util'
import { slot } from '@sand/web-client/web/contract'
import type { HybridContent as Child } from '@sand/ui'
import { resultText } from '../items/results'

export const outputText = (text: Child, error: boolean) => (
  <pre className={['whitespace-pre-wrap wrap-anywhere font-mono text-xs', error ? 'text-danger-400' : 'text-neutral-400'].filter(Boolean).join(' ')}>{slot(text)}</pre>
)

export const errorBody = (tool: ToolView) => outputText(tildeHome(resultText(tool.result)) || 'The tool failed without a message', true)

export const truncatedNote = ({ metaLine }: Kit, count: number, position: TruncatedAt) => (
  <div className={['flex', position === 'before' ? 'mb-1' : 'mt-1'].filter(Boolean).join(' ')}>
    {slot(metaLine(`${plural(count, position === 'before' ? 'earlier line' : 'more line')} not shown`))}
  </div>
)
