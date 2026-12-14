import { type Agents, isPersistent } from '@sand/agents/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import type { Mode, ModeState } from './contract'
import type { Stores } from './store'

export interface Scope extends ModeState {
  chain: string[]
  home: string
}

export interface Finders {
  orchestrator(): Orchestrator | undefined
  agents?(): Agents | undefined
}

interface Found {
  at: string
  mode: Mode
}

const MAX_DEPTH = 32

export const createScopes = (stores: Stores, { orchestrator, agents }: Finders) => {
  const starterOf = (at: string): string | undefined => orchestrator()?.starterOf(at)?.id

  const chainOf = (at: string, chain: string[] = []): string[] => {
    if (chain.length >= MAX_DEPTH || chain.includes(at)) return chain
    const next = starterOf(at)
    return next ? chainOf(next, [...chain, at]) : [...chain, at]
  }

  const explicit = (chain: string[]): Found | undefined =>
    chain.flatMap(at => {
      const mode = stores.modes.get(at)
      return mode ? [{ at, mode }] : []
    })[0]

  const isPersistentAgent = (id: string) => {
    const role = agents?.()?.get(id)?.role
    return role !== undefined && isPersistent(role)
  }

  const strictAfter = (chain: string[]) => chain.slice(1).some(isPersistentAgent)

  const scopeOf = (conversation: string): Scope => {
    const chain = chainOf(conversation)
    const home = chain.at(-1)!
    const found = explicit(chain)
    return {
      mode: found?.mode ?? 'off',
      chain,
      home: found?.at ?? home,
      strict: strictAfter(chain),
      ...(found && found.at !== conversation && { from: found.at }),
    }
  }

  return scopeOf
}

export type Scopes = ReturnType<typeof createScopes>
