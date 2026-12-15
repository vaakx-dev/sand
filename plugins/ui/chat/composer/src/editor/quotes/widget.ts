import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import type { Kit } from '@sand/ui-kit/contract'
import { drawWidget, removeWidget } from '../widgets'
import { remove, reply } from './commands'
import { quoteSpans } from './field'
import { quoteRow } from './row'

class QuoteWidget extends WidgetType {
  constructor(
    readonly kit: Kit,
    readonly text: string,
  ) {
    super()
  }

  override eq(other: QuoteWidget) {
    return other.text === this.text
  }

  toDOM(view: EditorView) {
    return drawWidget(view, 'div', row => {
      const at = () => view.posAtDOM(row)
      return quoteRow(this.kit, this.text, { reply: () => reply(view, at()), remove: () => remove(view, at()) })
    })
  }

  override destroy(host: HTMLElement) {
    removeWidget(host)
  }
}

export const quoteWidgets = (kit: Kit) =>
  EditorView.decorations.compute([quoteSpans], state =>
    Decoration.set(state.field(quoteSpans).map(span => Decoration.replace({ widget: new QuoteWidget(kit, span.run.text), block: true }).range(span.from, span.to))),
  )
