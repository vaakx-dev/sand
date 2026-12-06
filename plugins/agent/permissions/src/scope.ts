import { type Agents, isPersistent } from '@sand/agents/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import { type Mode, type ModeState, strictness } from './contract'
import type { Stores } from './store'

export interface Scope extends ModeState {
  chain: ConversationRef[]
  home: ConversationRef
  lead?: ConversationRef
}

export interface Finders {
  orchestrator(): Orchestrator | undefined
  agents?(): Agents | undefined
}

interface Found {
  at: ConversationRef
  mode: Mode
}

const MAX_DEPTH = 32

const same = (a: ConversationRef, b: ConversationRef) => a.owner === b.owner && a.id === b.id

export const createScopes = (stores: Stores, { orchestrator, agents }: Finders) => {
  const starterOf = (at: ConversationRef) => (at.owner === 'thread' ? orchestrator()?.starterOf(at.id) : undefined)

  const leadOf = (at: ConversationRef): ConversationRef | undefined => orchestrator()?.parentOf(at)

  const chainOf = (at: ConversationRef, chain: ConversationRef[] = []): ConversationRef[] => {
    if (chain.length >= MAX_DEPTH || chain.some(seen => same(seen, at))) return chain
    const next = starterOf(at)
    return next ? chainOf(next, [...chain, at]) : [...chain, at]
  }

  const explicit = (chain: ConversationRef[]): Found | undefined =>
    chain.flatMap(at => {
      const mode = stores.modes.get(at)
      return mode ? [{ at, mode }] : []
    })[0]

  const isPersistentRef = (at: ConversationRef) => {
    if (at.owner === 'bot' || at.owner === 'project') return true
    const role = agents?.()?.get(at.id)?.role
    return role !== undefined && isPersistent(role)
  }

  const strictAfter = (chain: ConversationRef[]) => chain.slice(1).some(isPersistentRef)

  const stricter = (own: Found | undefined, lead: ConversationRef, ceiling: Scope): Found | undefined => {
    if (ceiling.mode === 'off') return own
    if (own && strictness[own.mode] >= strictness[ceiling.mode]) return own
    return { at: ceiling.from ?? lead, mode: ceiling.mode }
  }

  const scopeOf = (conversation: ConversationRef): Scope => {
    const own = chainOf(conversation)
    const home = own.at(-1)!
    const lead = leadOf(home)
    const ceiling = lead && scopeOf(lead)
    const found = lead && ceiling ? stricter(explicit(own), lead, ceiling) : explicit(own)
    return {
      mode: found?.mode ?? 'off',
      chain: ceiling ? [...own, ...ceiling.chain] : own,
      home: found && own.some(at => same(at, found.at)) ? found.at : home,
      strict: strictAfter(own),
      ...(lead && { lead }),
      ...(found && !same(found.at, conversation) && { from: found.at }),
    }
  }

  return scopeOf
}

export type Scopes = ReturnType<typeof createScopes>
