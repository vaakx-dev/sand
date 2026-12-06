import { wire } from '@sand/devices-contract'
import { inspector } from '@sand/inspector/contract'
import { kit } from '@sand/ui-kit/contract'
import { threads, turns } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { commandsOf } from './commands'
import { subagentsOf } from './subagents'

export default definePlugin({
  name: 'inspector-helpers',
  description: 'The active and recent child agents and background commands of a chat in Details',
  inject: { inspector, kit, wire, threads, turns },
  apply(ctx) {
    const subagents = subagentsOf(ctx, ctx)
    const commands = commandsOf(ctx, ctx.kit)

    ctx.effect(() => ctx.inspector.row({ id: 'helpers', group: 'helpers', order: 60, shows: subject => !subject.draft && subagents.shows(subject), render: subagents.render }))
    ctx.effect(() => ctx.inspector.row({ id: 'commands', group: 'helpers', order: 65, shows: subject => !subject.draft && commands.shows(subject), render: commands.render }))
  },
})
