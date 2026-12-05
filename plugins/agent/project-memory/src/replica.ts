import { type Memory, type MemoryRef, newer, type Versions } from '@sand/memory/contract'
import { type EntryRef, type Exchanged, projectMemorySpace, type Revision } from './contract'

const refOf = (project: string): MemoryRef => ({ space: projectMemorySpace, id: project })

const refsIn = (versions: Versions): EntryRef[] => Object.entries(versions).flatMap(([project, ids]) => Object.keys(ids).map(id => ({ project, id })))

const createReplica = (memory: Memory, ready: () => Promise<void>) => {
  const versions = async () => {
    await ready()
    return memory.versions(projectMemorySpace)
  }

  const revisions = async (refs: EntryRef[]) => {
    const byProject = [...Map.groupBy(refs, ref => ref.project)]
    const found = await Promise.all(
      byProject.map(async ([project, group]) => (await memory.entries(refOf(project), group.map(ref => ref.id))).map(entry => ({ project, entry }))),
    )
    return found.flat()
  }

  return {
    versions,
    revisions,
    async exchange(theirs: Versions): Promise<Exchanged> {
      const ours = await versions()
      const newerHere = refsIn(ours).filter(({ project, id }) => newer(ours[project]![id], theirs[project]?.[id]))
      const wanted = refsIn(theirs).filter(({ project, id }) => newer(theirs[project]![id], ours[project]?.[id]))
      return { revisions: await revisions(newerHere), wanted }
    },
    async take(offered: Revision[]) {
      await ready()
      const byProject = [...Map.groupBy(offered, revision => revision.project)]
      await Promise.all(byProject.map(([project, group]) => memory.merge(refOf(project), group.map(revision => revision.entry))))
    },
  }
}

type Replica = ReturnType<typeof createReplica>

export { createReplica, type Replica }
