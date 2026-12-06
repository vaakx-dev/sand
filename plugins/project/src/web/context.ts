import { pcs, wire } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { fileIndex, projects, threads } from '@sand/web-client/contract'
import type { Context } from 'drydock'

const inject = { projects, pcs, threads, kit, fileIndex, wire }

type ProjectsContext = Context<typeof inject>

type FindContext = Context<Pick<typeof inject, 'threads' | 'fileIndex'>>

export { inject, type FindContext, type ProjectsContext }
