import type { Kit } from '@sand/ui-kit/contract'
import { Watch } from '@sand/web-client/web/contract'
import type { Suggestion } from '../contract'

export interface HintParts {
  kit: Kit
  placeholder: () => string
  suggestion: () => Suggestion | undefined
  coarse: () => boolean
  accept(): void
}

const keepFocus = (event: React.MouseEvent) => event.preventDefault()

const pill = ({ kit, coarse, accept }: HintParts) => (
  <button
    type="button"
    className="ui-pill pointer-events-auto ml-1.5 inline-flex h-5 cursor-pointer items-center gap-1 bg-neutral-800 px-2 text-xs font-medium text-neutral-400 hover:bg-neutral-700 hover:text-neutral-100"
    aria-label="Use this message"
    onMouseDown={keepFocus}
    onClick={accept}
  >
    <Watch source={coarse}>{touch => kit.icon(touch ? 'return' : 'tab-key', 12)}</Watch>
    <span>{<Watch source={() => (coarse() ? 'Use' : 'Tab')}>{value => value}</Watch>}</span>
  </button>
)

export const hint = (parts: HintParts) => () => (
  <span>
    {<Watch source={() => parts.suggestion()?.text ?? parts.placeholder()}>{value => value}</Watch>}
    <Watch source={() => Boolean(parts.suggestion())}>{shown => (shown ? pill(parts) : null)}</Watch>
  </span>
)
