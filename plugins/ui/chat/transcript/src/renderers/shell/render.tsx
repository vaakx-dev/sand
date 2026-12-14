import { reactView, slot } from '@sand/web-client/web/contract'
import type { ToolBadge, ToolRenderer, ToolView, ToolViews } from '../../contract'
import type { Kit } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'

const shownLines = 400
const trailer = /\n?\[exit code (-?\d+)(?:, took ([^,\]]+))?(?:, stopped: ([^\]]+))?\]\s*$/

const parse = (text: string) => {
  const found = trailer.exec(text)
  return { output: found ? text.slice(0, found.index) : text, code: found ? Number(found[1]) : undefined, took: found?.[2], stopped: found?.[3] }
}

export const shellRenderer = ({ codeBlock, fold, metaLine, statusLabel }: Kit, { errorBody, field, resultText, truncatedNote }: ToolViews): ToolRenderer => {
  const command = (tool: ToolView) => field(tool.call.input, 'command')
  const multiline = (tool: ToolView) =>
    command(tool).includes('\n') && <div className="mb-2">{slot(codeBlock({}, reactView(<span className="text-neutral-500">{'$ '}</span>), tildeHome(command(tool))))}</div>
  return {
    icon: 'term',
    verb: 'Ran',
    activeVerb: 'Running',
    label(tool) {
      const value = command(tool)
      const first = value.split('\n')[0] ?? ''
      return value.includes('\n') ? `${first} …` : first
    },
    meta: tool => (tool.result ? (parse(resultText(tool.result)).took ?? '') : ''),
    badge(tool): ToolBadge | undefined {
      if (!tool.result) return undefined
      if (tool.result.isError) return { text: statusLabel('failed'), tone: 'danger' }
      const { code, stopped } = parse(resultText(tool.result))
      if (stopped) return { text: 'stopped', tone: 'danger' }
      return code === undefined || code === 0 ? undefined : { text: `exit ${code}`, tone: 'danger' }
    },
    copy: command,
    body(tool) {
      if (!tool.result) return multiline(tool) || undefined
      if (tool.result.isError)
        return (
          <div>
            {slot(multiline(tool))}
            {slot(errorBody(tool))}
          </div>
        )
      const { output, stopped } = parse(resultText(tool.result))
      const lines = output.split('\n')
      const hidden = Math.max(0, lines.length - shownLines)
      const shown = lines.slice(hidden).join('\n')
      return (
        <div>
          {slot(multiline(tool))}
          {slot(hidden > 0 && truncatedNote(hidden, 'before'))}
          {slot(
            shown ? fold({ lines: lines.length - hidden, chars: shown.length }, codeBlock({}, tildeHome(shown))) : <div className="flex">{slot(metaLine('No output'))}</div>,
          )}
          {slot(stopped && <div className="mt-1 flex">{slot(metaLine(`Stopped: ${stopped}`))}</div>)}
        </div>
      )
    },
  }
}
