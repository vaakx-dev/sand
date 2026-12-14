import { duration } from '@sand/util'
import { reactView, slot, Watch } from '@sand/web-client/web/contract'
import { clock, type Derive, type Sig } from '@sand/reactive'
import { ranText, type Row } from '@sand/transcript/contract'
import type { TurnHead, TurnPhase } from './fold'
import type { ShownWait } from '../wait'
import type { TurnContext } from './rows'

const took = (head: TurnHead) => {
  const time = `Worked for ${duration(Math.max(1000, head.end - (head.start ?? head.end)))}`
  return head.summary ? `${time} · ${head.summary}` : time
}

const labels: Record<TurnPhase, (head: TurnHead) => string> = {
  thinking: () => 'Thinking',
  working: head => (head.summary ? `Working · ${head.summary}` : 'Working'),
  waiting: () => 'Needs you',
  done: took,
}

const busy = (phase: TurnPhase) => phase === 'thinking' || phase === 'working'

const stepTime = (started: number) => {
  const now = clock()
  return (
    <span className="ui-metric shrink-0 whitespace-pre">
      {slot(() => {
        const ran = ranText(started, now.get())
        return ran && ` · running ${ran}`
      })}
    </span>
  )
}

const liveThought = (data: Derive<TurnHead>, open: Sig<boolean>) => (
  <Watch source={() => (open.get() ? undefined : data.get().thought?.key)}>
    {key => (key === undefined ? undefined : <span className="line-clamp-2 animate-fade pl-5 wrap-anywhere sm:line-clamp-1">{slot(() => data.get().thought?.body)}</span>)}
  </Watch>
)

export const turnRow = (head: TurnHead, context: TurnContext): Row<TurnHead> => ({
  key: head.key,
  data: head,
  view: data => {
    const { chevron, plainButton, spinner } = context.kit
    const { open, toggle } = context.states.get(head.key)
    const label = () => labels[data.get().phase](data.get())
    return (
      <div className="chat-row mb-3 flex min-w-0">
        {slot(
          plainButton(
            {
              'aria-expanded': () => String(open.get()),
              title: label,
              class: 'ui-pill flex min-w-0 max-w-full flex-col text-left text-xs text-neutral-400 transition-colors hover:text-neutral-200 aria-expanded:text-neutral-200',
              onClick: () => {
                toggle()
                context.repaint()
              },
            },
            reactView(
              <span className="flex min-w-0 items-center gap-2 leading-6 touch:leading-8">
                <span className="inline-flex w-3 shrink-0 justify-center">
                  <Watch source={() => busy(data.get().phase)}>{live => (live ? spinner('xs') : chevron(() => open.get(), 'xs'))}</Watch>
                </span>
                <span className="flex min-w-0">
                  <span className="min-w-0 truncate">{slot(label)}</span>
                  <Watch source={() => data.get().stepStarted}>{started => (started ? stepTime(started) : undefined)}</Watch>
                </span>
              </span>,
            ),
            reactView(liveThought(data, open)),
          ),
        )}
      </div>
    )
  },
})

export const waitingRow = (head: TurnHead, context: TurnContext, wait: ShownWait): Row<TurnHead> => ({
  key: `${head.key}:wait:${wait.key}`,
  data: head,
  view: () => {
    const { chevron, plainButton } = context.kit
    const { open, toggle } = context.states.get(head.key)
    return (
      <div className="chat-row mb-3 flex min-w-0 items-center gap-2">
        {slot(
          plainButton(
            {
              'aria-expanded': () => String(open.get()),
              'aria-label': 'Show the steps',
              class: 'ui-pill flex min-h-6 w-3 shrink-0 items-center justify-center text-neutral-500 hover:text-neutral-400 touch:min-h-8',
              onClick: () => {
                toggle()
                context.repaint()
              },
            },
            chevron(() => open.get(), 'xs'),
          ),
        )}
        {slot(wait.render())}
      </div>
    )
  },
})
