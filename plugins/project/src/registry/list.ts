import { samePath } from '@sand/util/fs'
import { existsSync } from 'node:fs'
import type { Project, ProjectList, ProjectPlace } from '../contract'

export const localCopy = (project: Project, device: string) => {
  const copy = project.copies[device]
  return copy && !copy.removed && !project.deleted ? copy : undefined
}

export const projectAt = (projects: Project[], device: string, path: string) =>
  projects.find(project => {
    const copy = localCopy(project, device)
    return copy !== undefined && samePath(copy.path, path)
  })

export const removedCopyAt = (projects: Project[], device: string, path: string) =>
  projects.find(project => {
    const copy = project.copies[device]
    return !project.deleted && copy?.removed && samePath(copy.path, path)
  })

const EXISTENCE_TTL_MS = 5_000

interface CachedPath {
  present: boolean
  checkedAt: number
}

interface ListerOptions {
  ttlMs?: number
  now?: () => number
  exists?: (path: string) => boolean
}

const projectList = (projects: Project[], place: ProjectPlace, exists: (path: string) => boolean = existsSync): ProjectList => {
  const missing = projects.filter(project => {
    const copy = localCopy(project, place.device)
    return copy && !exists(copy.path)
  })
  return { ...place, projects, missing: missing.map(project => project.id) }
}

const createProjectLister = ({ ttlMs = EXISTENCE_TTL_MS, now = Date.now, exists = existsSync }: ListerOptions = {}) => {
  const cached = new Map<string, CachedPath>()

  const present = (path: string) => {
    const at = now()
    const entry = cached.get(path)
    if (entry && at - entry.checkedAt < ttlMs) return entry.present
    const found = exists(path)
    cached.set(path, { present: found, checkedAt: at })
    return found
  }

  return {
    list: (projects: Project[], place: ProjectPlace) => projectList(projects, place, present),
    invalidate: () => cached.clear(),
  }
}

export { createProjectLister, projectList }
