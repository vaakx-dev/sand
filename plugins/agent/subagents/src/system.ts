import { promptBase, replaceIntro } from '@sand/prompt/contract'
import type { Context } from 'drydock'
import type { Resolve } from './layers'
import type { Meta } from './meta'

const FINDER_NOTE =
  'Read-only mode: look and change nothing. Tools that write, delete, send or spend are blocked. Report what you find or say when something is missing.'

function agentPrompt(ctx: Context, resolve: Resolve, meta: Meta) {
  return ctx.on(promptBase, async (parts, session) => {
    const info = meta(session)
    if (!info || session.kind !== 'agent') return undefined
    const childRole = meta.child(session)?.role ?? 'sub'
    const rolePrompt = info.name && (await resolve(session.cwd, session.project)).get(info.name)?.prompt
    const extra = [...(info.role === 'finder' ? [FINDER_NOTE] : []), ...(rolePrompt ? [`# Your role\n\n${rolePrompt}`] : [])]
    return replaceIntro(parts, childRole, { name: session.title || undefined }, extra)
  })
}

export { agentPrompt }
