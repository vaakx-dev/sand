import { type ChangeState, changesLive, type ChangesLive } from '@sand/changes/contract'
import { pcHello, type Wire } from '@sand/devices-contract'
import { gitLive, type GitLive, repoOf } from '@sand/git/contract'
import { githubPulls, type Pull } from '@sand/github/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { sig, type Sig } from '@sand/reactive'
import { grouped } from '@sand/util'
import type { Context } from 'drydock'
import type { GitFacts } from './actions'
import { keyedFacts } from './facts'

interface Place {
  device: string
  cwd: string
}

interface Branch extends Place {
  branch: string
}

const MERGEABLE = new Set<ChangeState>(['ready', 'failed'])

const placeKey = ({ device, cwd }: Place) => `${device}\0${cwd}`

const branchKey = (branch: Branch) => `${placeKey(branch)}\0${branch.branch}`

function gitModel(ctx: Context, wire: Wire) {
  const git = sig<GitLive | undefined>(undefined)
  const threads = sig<ChangesLive | undefined>(undefined)
  ctx.watch(gitLive, found => git.set(found))
  ctx.watch(changesLive, found => threads.set(found))
  const pullFacts = () => keyedFacts(branchKey, ({ device, cwd }: Branch) => wire.call(githubPulls, { cwd }, device))
  const devices = new Map<string, Sig<ReturnType<typeof pullFacts>>>()
  const pulls = (device: string) => grouped(devices, device, () => sig(pullFacts())).get()
  ctx.on(pcHello, device => devices.get(device)?.set(pullFacts()))

  const mergeTarget = (session: string, device: string, main: string) => {
    const changes = threads.get()?.get(session, device)
    if (!changes || !MERGEABLE.has(changes.state)) return undefined
    return repoOf(git.get()?.status(device, main))?.branch
  }

  const factsOf = ({ session, device, cwd }: Subject): GitFacts | undefined => {
    if (!cwd) return undefined
    const status = git.get()?.status(device, cwd)
    const local = repoOf(status)
    if (!local) return undefined
    const { branch, isDefault, worktree, main } = local
    return {
      local,
      remote: status?.remote,
      pulls: branch && !isDefault ? pulls(device).get({ device, cwd, branch }) : undefined,
      mergeInto: worktree ? mergeTarget(session, device, main) : undefined,
    }
  }

  return {
    hasRepo: ({ device, cwd }: Subject) => Boolean(cwd && repoOf(git.get()?.status(device, cwd))),
    factsOf,
    renew(place: Place) {
      const local = repoOf(git.get()?.status(place.device, place.cwd))
      if (local?.branch && !local.isDefault) pulls(place.device).refetch(input => input.cwd === place.cwd && input.branch === local.branch)
    },
    opened(branch: Branch, pull: Pull) {
      pulls(branch.device).patch(branchKey(branch), found => [...(found ?? []), pull])
    },
  }
}

type GitModel = ReturnType<typeof gitModel>

export { gitModel, type GitModel, type Place }
