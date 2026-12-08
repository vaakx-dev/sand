import { type Effort, efforts, type llm, type ModelInfo } from '@sand/accounts/contract'
import type { modelSettings } from '@sand/model/contract'
import { sessions } from '@sand/chats/contract'
import { usageRecord } from '@sand/usage/contract'
import type { Context } from 'drydock'
import type { AskRequest } from './contract'
import { reply } from './reply'

export type AskContext = Context<{ llm: typeof llm; modelSettings: typeof modelSettings }>

const noModel = 'No model available. Sign in to a model provider in Settings › Accounts.'

const charsPerToken = 4
const promptShare = 0.6

const capped = (prompt: string, context: number | undefined) => (context ? prompt.slice(0, Math.floor(context * promptShare * charsPerToken)) : prompt)

const lowestEffort = (supported: Effort[]) => efforts.find(level => supported.includes(level))

const effortOf = (wanted: Effort | undefined, picked: Effort | undefined, info: ModelInfo | undefined): Effort | undefined => {
  if (!wanted || !info) return picked
  if (!info.efforts.length) return undefined
  if (info.efforts.includes(wanted)) return wanted
  return wanted === 'none' ? lowestEffort(info.efforts) : picked
}

export const createText =
  (ctx: AskContext) =>
  async (request: AskRequest) => {
    const { system, prompt, session: id, signal, use } = request
    const { model, effort: picked, speed } = ctx.modelSettings.pick(use)
    if (!model) throw new Error(noModel)
    const info = ctx.llm.find?.(model)
    const effort = effortOf(request.effort, picked, info)
    const session = id ? ctx.get(sessions)?.open(id) : undefined
    const text = capped(prompt, info?.context)
    const release = ctx.busy()
    try {
      const answer = await reply(
        ctx.llm,
        { system, messages: [{ role: 'user', content: [{ type: 'text', text }] }], tools: [], model, ...(effort && { effort }), ...(speed && { speed }) },
        signal,
      )
      session?.append('usage', usageRecord(ctx.llm.provider?.(model), model, answer.usage, answer.source))
      return answer.text
    } finally {
      release()
    }
  }
