import { helloSkills, type SkillSummary, skillsChange as skillsUpdate, skillsList } from '@sand/skills/contract'
import type { Wire } from '@sand/devices-contract'
import { coalesced } from '@sand/reactive'
import type { Context } from 'drydock'
import { type SkillIndex, skillsChange, type Thread, threadSelect, type Threads } from '../contract'
import { onHomeHello } from '../greeted'

const GLOBAL_KEY = '{}'

const hasOwnScope = (thread: Thread) => Boolean(thread.info.project || thread.info.cwd || thread.info.kind === 'agent')

const listInput = (threads: Threads) => {
  const current = threads.current()
  if (current) return hasOwnScope(current) ? { session: current.id } : {}
  const cwd = threads.cwd()
  return cwd ? { cwd } : {}
}

export const createSkillIndex = (ctx: Context, wire: Wire, threads: Threads): SkillIndex => {
  let skills: SkillSummary[] = []
  let globalSignature: string | undefined
  let asked = 0

  const set = (next: SkillSummary[]) => {
    if (skills === next) return
    skills = next
    ctx.emit(skillsChange)
  }

  const lists = new Map<string, SkillSummary[]>()

  const refresh = coalesced(ctx, () => {
    const ticket = ++asked
    const input = listInput(threads)
    const key = JSON.stringify(input)
    const known = lists.get(key)
    if (known) return set(known)
    wire.call(skillsList, input).then(
      next => {
        lists.set(key, next)
        if (ticket === asked) set(next)
      },
      () => {},
    )
  })

  const fresh = () => {
    lists.clear()
    globalSignature = undefined
    refresh()
  }

  const offered = () => wire.hello(helloSkills) !== undefined

  onHomeHello(ctx, wire, () => {
    const fromHello = wire.hello(helloSkills)
    if (fromHello === undefined) return set([])
    const signature = JSON.stringify(fromHello)
    if (signature !== globalSignature) {
      globalSignature = signature
      lists.clear()
      lists.set(GLOBAL_KEY, fromHello)
    }
    const known = lists.get(JSON.stringify(listInput(threads)))
    if (known) return set(known)
    set(fromHello)
    refresh()
  })

  ctx.on(threadSelect, () => {
    if (offered()) refresh()
  })
  ctx.effect(() => wire.on(skillsUpdate, fresh))
  return { list: () => skills }
}
