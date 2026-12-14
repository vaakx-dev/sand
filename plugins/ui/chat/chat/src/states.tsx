import type { Kit } from '@sand/ui-kit/contract'
import { slot } from '@sand/web-client/web/contract'
import type { HybridContent as Child } from '@sand/ui'

const stateFrame = (state: Child) => <div className="flex justify-center pt-4">{slot(state)}</div>

export const emptyState = ({ pageColumn }: Kit, state: Child) => <div className={[pageColumn, 'px-4 py-4'].filter(Boolean).join(' ')}>{slot(state)}</div>

export const failed = ({ errorState }: Kit, message: string, retry: () => void) => stateFrame(errorState({ text: `Couldn't load this thread: ${message}`, retry }))
