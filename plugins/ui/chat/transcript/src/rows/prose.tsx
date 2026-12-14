import { collectScope, disposeAll, effect } from '@sand/reactive'
import { oneLine } from '@sand/util'
import { menuTarget, Watch, When } from '@sand/web-client/web/contract'
import { streamedMarkdown } from '../integrations/streamed'
import { actionRow, row, tapReveal, workFrame, type RowMaker } from './row'
import { thinkingStep } from './thinking'

export const textRow: RowMaker<'text'> = (item, context) =>
  row(`text:${item.key}`, item, (data, place) => {
    const text = data.map(value => value.text)
    const streaming = data.map(value => value.streaming)
    const railed = () => place?.get().railed ?? false
    const mount = (node: HTMLDivElement | null) => {
      if (!node) return
      const { scope } = collectScope(() => {
        const render = streamedMarkdown(node, context.markdown, context.prose)
        effect(() => render(text.get(), streaming.get()))
      })
      return () => disposeAll(scope)
    }
    const spec = () => ({ title: 'Message', subtitle: oneLine(text.get()).slice(0, 80), actions: context.reply?.(text.get()) ?? [] })
    const reveal = tapReveal()
    const target = menuTarget(context.menu.target(spec, reveal.onClick, 'text'))
    return (
      <Watch source={railed}>
        {rail => (
          <div ref={target} className={`group relative text-sm ${rail ? 'my-1' : 'mt-2 mb-1'}`} data-item={item.key}>
            <div data-part="agent-message" className="chat-row">
              <div ref={mount} data-quote="" className={`leading-relaxed wrap-anywhere ${rail ? 'text-neutral-400' : 'text-neutral-100'}`} />
            </div>
            <When source={() => !railed() && !streaming.get()}>
              {() =>
                actionRow(
                  { shownOnTouch: () => (place?.get().last ?? false) || reveal.tapped.get(), space: 'kept', class: '-ml-1' },
                  context.kit.copyButton({ text: () => text.get(), size: 'sm' }),
                  context.menu.button(spec, { size: 'sm' }),
                )
              }
            </When>
          </div>
        )}
      </Watch>
    )
  })

export const thinkingRow: RowMaker<'thinking'> = (item, context) =>
  row(`thinking:${item.key}`, item, data =>
    workFrame(
      thinkingStep(context.kit, { item: item.key, streaming: data.map(value => value.streaming), text: data.map(value => value.text), ...context.states.get(item.key) }),
    ),
  )
