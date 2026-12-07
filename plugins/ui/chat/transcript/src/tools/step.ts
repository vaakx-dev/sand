import type { ToolBadge, ToolStatus, ToolStepOptions, ToolView } from '../contract'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import { clock, derive, div, dynamicChild, show, span, untrack, type Sig } from '@vaakx-dev/vrui'
import { stepBody, stepLine, stepMark, type StepState } from '../rows/line'
import { isRecord, tildeHome } from '@sand/util'
import { relativeTo } from './relative'
import { ranText } from './time'

const states: Record<ToolStatus, StepState> = { pending: 'running', running: 'running', done: 'done', failed: 'failed' }

const runningTime = (started: number) => {
  const now = clock()
  return span({ class: 'ui-metric shrink-0' }, () => ranText(started, now.get()))
}

const countTone = (part: string) => {
  if (/^[+]\d+$/.test(part)) return 'text-success-400'
  if (/^−\d+$/.test(part)) return 'text-danger-400'
  return undefined
}

const counts = (text: string) =>
  text.split(/([+]\d+|−\d+)/).map(part => {
    const tone = countTone(part)
    return tone ? span({ class: tone }, part) : part
  })

const progressTail = (lines: string[]) =>
  div({ class: 'font-mono text-xs text-neutral-500' }, lines.map(line => div({ class: 'truncate whitespace-pre' }, line || ' ')))

const inputSize = () => {
  let seen: unknown = Symbol()
  let size = 0
  return (input: unknown) => {
    if (input !== seen) {
      seen = input
      size = JSON.stringify(input ?? null).length
    }
    return size
  }
}

const metaView = (text: string) => span({ class: 'truncate', title: text }, counts(text))

const badgeTones: Record<ToolBadge['tone'], string> = { danger: 'text-danger-400', neutral: 'text-neutral-500' }

const FILE_FIELDS = ['path', 'file_path', 'filePath', 'notebook_path']

const filePathOf = (input: unknown) =>
  isRecord(input) ? FILE_FIELDS.map(field => input[field]).find((value): value is string => typeof value === 'string' && value !== '') : undefined

const badgeView = (found: ToolBadge | undefined) => found && span({ class: ['shrink-0', badgeTones[found.tone]] }, found.text)

export const toolStep = (
  kit: Kit,
  tool: Sig<ToolView>,
  { renderer, version, open, toggle, menu, fileOpener }: ToolStepOptions,
  cwd: string | undefined,
) => {
  const { contextMenu, copyButton, shine } = kit
  const current = () => renderer(tool.get().call.name)
  const sizeOf = inputSize()
  const signature = derive(() => {
    const { status, result, call } = tool.get()
    return [status, result ? 1 : 0, sizeOf(call.input), version.get()].join(':')
  })
  const shown = derive(() => {
    signature.get()
    const value = untrack(() => tool.get())
    const found = renderer(value.call.name)
    return { verb: found.verb, activeVerb: found.activeVerb, label: tildeHome(relativeTo(cwd, found.label(value))), meta: found.meta(value), badge: found.badge(value) }
  })
  const state = derive(() => states[tool.get().status])
  const running = derive(() => state.get() === 'running')
  const verb = derive(() => (running.get() ? shown.get().activeVerb : shown.get().verb))
  const label = derive(() => [verb.get(), shown.get().label].filter(Boolean).join(' '))
  const copy = () => current().copy(tool.get())
  const body = dynamicChild(
    derive(() => (open.get() ? signature.get() : '')),
    value => {
      const content = value ? current().body(tool.get()) : undefined
      return content && stepBody(content)
    },
  )
  const tail = dynamicChild(
    derive(() => (running.get() ? tool.get().progress : undefined)),
    lines => (lines?.length ? stepBody(progressTail(lines)) : undefined),
  )
  const own = menu ?? contextMenu()
  const filePath = derive(() => filePathOf(tool.get().call.input))
  const openFile = () => {
    const path = filePath.get()
    if (path) fileOpener?.()?.(path)
  }
  const fileButton = show(
    () => Boolean(filePath.get() && fileOpener?.()),
    () => kit.iconButton({ size: 'sm', title: 'Open file', 'aria-label': 'Open file', onClick: openFile }, kit.icon('file-text', 'sm')),
  )
  const spec = (): MenuSpec => ({
    title: shown.get().verb,
    subtitle: shown.get().label,
    actions: [
      ...current().actions(tool.get()),
      { id: 'toggle', label: open.get() ? 'Collapse' : 'Expand', icon: open.get() ? 'up' : 'down', run: toggle },
    ],
  })
  const line = stepLine(
    kit,
    {
      mark: dynamicChild(state, value => stepMark(kit, value, current().icon)),
      label: [
        dynamicChild(running, live => (live ? shine(verb) : span({ class: 'shrink-0' }, verb))),
        span({ class: 'min-w-0 truncate font-mono text-xs text-neutral-100' }, () => shown.get().label),
      ],
      title: label,
      meta: span(
        { class: 'ui-metric ml-auto flex max-w-1/2 shrink-0 gap-2 pl-2 text-xs text-neutral-500' },
        dynamicChild(
          shown.map(value => value.badge),
          badgeView,
        ),
        dynamicChild(
          shown.map(value => value.meta),
          metaView,
        ),
        dynamicChild(
          derive(() => (running.get() ? tool.get().started : undefined)),
          started => (started ? runningTime(started) : undefined),
        ),
      ),
      expanded: open,
      actions: [
        fileButton,
        copyButton({ text: copy }),
        show(
          () => current().actions(tool.get()).length > 0,
          () => own.button(spec, { size: 'sm' }),
        ),
      ],
      onToggle: toggle,
      headProps: own.target(spec, undefined, 'text'),
    },
    body,
    tail,
  )
  return menu ? line : div(line, own.view())
}
