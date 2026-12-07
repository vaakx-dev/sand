import { pcs } from '@sand/devices-contract'
import { kit } from '@sand/ui-kit/contract'
import { fileIndex, projects, savedFolders, threads } from '@sand/web-client/contract'
import type { Context } from 'drydock'

const inject = { projects, savedFolders, pcs, threads, kit, fileIndex }

type ProjectsContext = Context<typeof inject>

type FindContext = Context<Pick<typeof inject, 'threads' | 'fileIndex'>>

export { inject, type FindContext, type ProjectsContext }
