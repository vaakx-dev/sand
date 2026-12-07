import type { Peers, PeerView } from '@sand/devices-contract'
import { projectsSync, type Project } from '../contract'
import { cleanProjects } from './clean'

export type Outcome = { state: 'ok'; projects: Project[] } | { state: 'error'; error: unknown }

const answer = (result: unknown): Outcome => {
  try {
    return { state: 'ok', projects: cleanProjects(result) }
  } catch {
    return { state: 'error', error: new Error('it did not answer with a project list') }
  }
}

export const exchange = async (peers: Peers, pc: PeerView, projects: Project[]): Promise<Outcome> => {
  try {
    return answer(await peers.call(pc.id, projectsSync, { projects }))
  } catch (error) {
    return { state: 'error', error }
  }
}
