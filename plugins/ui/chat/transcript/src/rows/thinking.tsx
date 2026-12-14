import type { Kit } from '@sand/ui-kit/contract'
import { Watch, slot, When } from '@sand/web-client/web/contract'
import type { Derive, Sig } from '@sand/reactive'
import { stepLine, stepMark } from './line'
import { thought } from '../thought'

export interface ThinkingProps {
  item: string
  streaming: Sig<boolean> | Derive<boolean>
  text: Sig<string> | Derive<string>
  open: Sig<boolean>
  toggle: () => void
}

export const thinkingStep = (kit: Kit, { item, streaming, text, open, toggle }: ThinkingProps) => {
  const parts = text.map(thought)
  const label = () => {
    const { title } = parts.get()
    const verb = streaming.get() ? 'Thinking' : 'Thought'
    return title ? `${verb} · ${title}` : verb
  }
  const expanded = () => open.get() && Boolean(parts.get().body)
  return stepLine(
    {
      mark: <Watch source={streaming}>{live => stepMark(kit, live ? 'running' : 'done')}</Watch>,
      label: <Watch source={streaming}>{live => <span className="min-w-0 truncate">{slot(live ? kit.shine(label) : label)}</span>}</Watch>,
      title: label,
      expanded,
      onToggle: toggle,
      item,
    },
    <When source={expanded}>{() => <div className="mt-1 mb-2 pl-5 whitespace-pre-wrap wrap-anywhere text-neutral-500">{slot(() => parts.get().body)}</div>}</When>,
  )
}
