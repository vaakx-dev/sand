import { type Entry, type Message, promptText, sessions } from '@sand/chats/contract'
import { type Moment, notify } from '@sand/devices-notify/contract'
import { permissions, vetCommand } from '@sand/permissions/contract'
import { projectAgents } from '@sand/projects/contract'
import { schedules } from '@sand/schedules/contract'
import { server } from '@sand/server/contract'
import { shellRunner } from '@sand/shell/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { runCheck } from './check'
import { fireProjectRoutine } from './fire'
import { createProjectRoutines, OWNER } from './routines'
import { serveProjectRoutines } from './serve'

const assistantText = (entry: Entry) =>
  entry.type === 'message' && (entry.data as Message).role === 'assistant' ? promptText(entry.data as Message) : ''

export default definePlugin({
  name: 'project-routines',
  description: 'Project-scoped scheduled routines for Project Leads and Team Leads backed by @sand/schedules',
  inject: { schedules, turns, sessions, projectAgents },
  apply(ctx) {
    const routines = createProjectRoutines(ctx.schedules)

    const lastSaid = (agentId: string) => {
      const session = ctx.sessions.open(agentId)
      if (!session) return ''
      const entries = session.path()
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const text = assistantText(entries[index]!)
        if (text) return text
      }
      return ''
    }

    const job = (agentId: string, jobId: string) => ctx.projectAgents.jobs(agentId).find(found => found.id === jobId)

    const tell = (agentId: string, moment: Moment) => {
      void ctx.get(notify)?.routeAttention({ owner: 'project', id: agentId }, moment).catch(error => ctx.report(error))
    }

    const check = (agentId: string, command: string, signal: AbortSignal) => {
      const cwd = ctx.sessions.open(agentId)?.cwd
      const vetted = vetCommand(ctx.get(permissions), { owner: 'project', id: agentId }, command)
      return runCheck({ runner: ctx.get(shellRunner), vetted, cwd }, command, signal)
    }

    ctx.effect(() =>
      ctx.schedules.handle(
        OWNER,
        fireProjectRoutine({
          turns: ctx.turns,
          chat: agentId => ctx.sessions.open(agentId),
          agent: agentId => ctx.projectAgents.get(agentId),
          summary: agentId => ctx.projectAgents.summary(agentId),
          job,
          check,
          lastSaid,
          tell,
        }),
      ),
    )

    ctx.watch(server, found => found && serveProjectRoutines(ctx, found, ctx.projectAgents, routines))
  },
})
