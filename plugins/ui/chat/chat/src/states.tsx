import type { Kit } from '@sand/ui-kit/contract'
import type { ReactNode as Child } from 'react'

const stateFrame = (state: Child) => <div className="flex justify-center pt-4">{state}</div>

export const emptyState = ({ pageColumn }: Kit, state: Child) => <div className={[pageColumn, 'px-4 py-4'].filter(Boolean).join(' ')}>{state}</div>

export const failed = ({ errorState }: Kit, message: string, retry: () => void) => stateFrame(errorState({ text: `Couldn't load this thread: ${message}`, retry }))
