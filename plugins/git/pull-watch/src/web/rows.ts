import type { Pull, PullState } from '@sand/github/contract'
import type { FollowedPull } from '../contract'

export interface Item {
  url: string
  number: number
  title: string
  state?: PullState
  following: boolean
  changed?: number
  error?: string
}

const LIVE = new Set<PullState>(['open', 'draft'])

export const itemsOf = (followed: FollowedPull[], pulls: Pull[]): Item[] => {
  const stateOf = new Map(pulls.map(pull => [pull.url, pull.state]))
  const following = new Set(followed.map(pull => pull.url))
  const kept = followed.map(({ id, thread, repo, ...pull }) => ({ ...pull, state: stateOf.get(pull.url), following: true }))
  const offered = pulls.filter(pull => LIVE.has(pull.state) && !following.has(pull.url)).map(pull => ({ ...pull, following: false }))
  return [...kept, ...offered]
}
