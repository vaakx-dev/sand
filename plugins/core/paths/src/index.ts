import { cli } from '@sand/config/contract'
import { type ProjectFiles, projectFiles } from '@sand/project/contract'
import { nearestRoot } from '@sand/util/fs'
import { definePlugin } from 'drydock'
import { homedir } from 'node:os'
import { type Paths, paths } from './contract'

const copyOf = (files: ProjectFiles | undefined, cwd: string, project?: string | null) => {
  if (!files) return undefined
  const pathOf = (id: string | null | undefined) => (id ? files.copies().find(copy => copy.project === id)?.path : undefined)
  return pathOf(project) ?? pathOf(files.ofFolder(cwd))
}

export default definePlugin({
  name: 'paths',
  description: 'Where sand keeps its files: the home folder and project folders',
  inject: { cli },
  apply(ctx) {
    const service: Paths = {
      home: ctx.cli.home,
      user: ctx.cli.user ?? { home: ctx.cli.sandbox ? ctx.cli.home : homedir(), env: process.env },
      projectFolder: (cwd, project) => copyOf(ctx.get(projectFiles), cwd, project) ?? nearestRoot(cwd) ?? cwd,
    }
    ctx.provide(paths, service)
  },
})
