import { sessions } from '@sand/chats/contract'
import { memory, type MemoryRef } from '@sand/memory/contract'
import { paths } from '@sand/paths/contract'
import { projectFiles } from '@sand/project/contract'
import { definePlugin } from 'drydock'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { projectId, projectMemorySpace } from './contract'
import { createReplica } from './replica'
import { syncAcrossPcs } from './sync'

const LEGACY_VERSIONS = 'versions.json'
const ADOPTED_MARK = '.adopted'

const refOf = (project: string): MemoryRef => ({ space: projectMemorySpace, id: project })

export default definePlugin({
  name: 'project-memory',
  description:
    "Gives each project one memory that its threads share and write, threads started by bots and threads on any of your PCs included, kept the same on every PC entry by entry; the project's bots read it",
  inject: { sessions, paths, memory },
  apply(ctx) {
    const legacyRoot = join(ctx.paths.home, 'project-memory')
    const adoptedMark = join(legacyRoot, ADOPTED_MARK)
    const legacyProjects = async () => {
      const found = await readdir(legacyRoot, { withFileTypes: true })
      return found.filter(entry => entry.isDirectory() && projectId(z).safeParse(entry.name).success).map(entry => entry.name)
    }
    const adopt = async (project: string) => {
      await ctx.memory.list(refOf(project))
      await rm(join(legacyRoot, project, LEGACY_VERSIONS), { force: true })
    }
    const adoptLegacy = async () => {
      if (!existsSync(legacyRoot) || existsSync(adoptedMark)) return
      await Promise.all((await legacyProjects()).map(adopt))
      await Bun.write(adoptedMark, '')
    }
    let adopting: Promise<void> | undefined
    const adopted = () => (adopting ??= adoptLegacy().catch(error => ctx.report(error)))

    ctx.effect(() =>
      ctx.memory.space({
        name: projectMemorySpace,
        title: 'Project memory',
        about: 'Shared by every thread in this project, on every PC.',
        of: conversation => ctx.sessions.open(conversation.id)?.project ?? undefined,
        legacy(project) {
          if (!projectId(z).safeParse(project).success) throw new Error(`No project ${project}`)
          return join(legacyRoot, project)
        },
        root: project => ctx.get(projectFiles)?.copies().find(copy => copy.project === project)?.path,
      }),
    )
    syncAcrossPcs(ctx, createReplica(ctx.memory, adopted))
  },
})
