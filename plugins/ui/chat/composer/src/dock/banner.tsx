import { slot } from '@sand/web-client/web/contract'
import type { HybridContent as Child } from '@sand/ui'

export const bannerRow = (...children: Child[]) => <div className="pb-2">{slot(children)}</div>
