import type { Kit } from '@sand/ui-kit/contract'
import { slot } from '@sand/web-client/web/contract'
import { prevent } from '@sand/reactive'

export interface QuoteActions {
  reply(): void
  remove(): void
}

export const quoteRow = ({ closeButton, quoteButton }: Kit, text: string, actions: QuoteActions) => (
  <div className="flex items-start gap-1 py-2 pl-1 text-sm">
    {slot(quoteButton({ class: 'flex-1', title: 'Reply below this quote', onMouseDown: prevent(), onClick: actions.reply }, text))}
    {slot(closeButton({ title: 'Remove quote', size: 'sm', onMouseDown: prevent(), onClick: actions.remove }))}
  </div>
)
