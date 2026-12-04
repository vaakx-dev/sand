import { request, schema, type, wireEvent } from '@sand/host-hub/contract'

export interface FollowedPull {
  id: string
  thread: string
  repo: string
  number: number
  url: string
  title: string
  changed?: number
  error?: string
}

export const PULL_NOTICE = 'pull'

export interface Remark {
  id: string
  author: string
  body: string
  url: string
  at: number
}

export type Verdict = 'approved' | 'requested changes' | 'reviewed' | 'dismissed a review'

export interface Said extends Remark {
  verdict?: Verdict
}

export interface ReviewThread {
  id: string
  path: string
  line?: number
  outdated: boolean
  remarks: Remark[]
}

export interface PullTalk {
  repo: string
  number: number
  title: string
  url: string
  threads: ReviewThread[]
  conversation: Said[]
}

const callers = 'any'

const one = schema(z => z.object({ thread: z.string().min(1) }))

const pull = schema(z => z.string().trim().min(1).describe('The pull request, as its URL or owner/name#number'))

export const pullFollowsChangeWire = wireEvent<[thread: string, pulls: FollowedPull[]]>('pull.follows.change')

export const pullFollows = request('pull.follows', { input: one, output: type<FollowedPull[]>(), callers })
export const pullFollow = request('pull.follow', { input: z => one(z).extend({ pull: pull(z) }), output: type<FollowedPull>(), callers })
export const pullTalk = request('pull.talk', { input: z => z.object({ pull: pull(z) }), output: type<PullTalk>(), callers: 'user' })
export const pullUnfollow = request('pull.unfollow', { input: z => one(z).extend({ pull: pull(z) }), output: type<boolean>(), callers })
