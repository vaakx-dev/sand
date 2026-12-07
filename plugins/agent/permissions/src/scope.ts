import { type Agents, isPersistent } from '@sand/agents/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import { type Mode, type ModeState, strictness } from './contract'
import type { Stores } from './store'

export interface Scope extends ModeState {
  chain: string[]
  home: string
  lead?: string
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

  const leadOf = (at: string): string | undefined => agents?.()?.get(at)?.parent ?? undefined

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

  const stricter = (own: Found | undefined, lead: string, ceiling: Scope): Found | undefined => {
    if (ceiling.mode === 'off') return own
    if (own && strictness[own.mode] >= strictness[ceiling.mode]) return own
    return { at: ceiling.from ?? lead, mode: ceiling.mode }
  }

  const scopeOf = (conversation: string): Scope => {
    const own = chainOf(conversation)
    const home = own.at(-1)!
    const lead = leadOf(home)
    const ceiling = lead && scopeOf(lead)
    const found = lead && ceiling ? stricter(explicit(own), lead, ceiling) : explicit(own)
    return {
      mode: found?.mode ?? 'off',
      chain: ceiling ? [...own, ...ceiling.chain] : own,
      home: found && own.includes(found.at) ? found.at : home,
      strict: strictAfter(own),
      ...(lead && { lead }),
      ...(found && found.at !== conversation && { from: found.at }),
    }
  }

  return scopeOf
}

export type Scopes = ReturnType<typeof createScopes>
