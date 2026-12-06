import { type UpdateChannel, updatesApply, updatesChannel, updatesCheck, updatesLater, updatesState } from '@sand/host-updates/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { statusText } from './status'

type UpdateInput = z.output<typeof updateInput>

const ACTIONS = ['status', 'check', 'install', 'later', 'channel'] as const

const READ_ACTIONS = new Set<UpdateInput['action']>(['status', 'check'])

const GROUP: McpGroup = {
  name: 'updates',
  label: 'sand updates',
  summary: 'see whether a newer sand is out, install it on your PCs and restart into it',
}

const updateInput = z.object({
  action: z.enum(ACTIONS).describe('The update operation to perform'),
  pc: z.string().min(1).optional().describe('Another of your PCs, by name (default: this PC)'),
  build: z.string().min(1).optional().describe('For install, the build id from status for the newest release'),
  channel: z.enum(['release', 'nightly', 'dev'] satisfies UpdateChannel[]).optional().describe('For channel: release, nightly, or dev'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

async function runUpdate(input: UpdateInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'status':
      return statusText(await call(updatesState, { pc: input.pc }), input.pc)
    case 'check':
      return statusText(await call(updatesCheck, { pc: input.pc }), input.pc)
    case 'install':
      return statusText(await call(updatesApply, { pc: input.pc, build: required(input.build, 'build') }), input.pc)
    case 'later':
      return statusText(await call(updatesLater, { pc: input.pc }), input.pc)
    case 'channel':
      return statusText(await call(updatesChannel, { pc: input.pc, channel: required(input.channel, 'channel') }), input.pc)
  }
}

const updateTool: McpTool<typeof updateInput> = {
  name: 'update',
  description: 'Check for, install, skip, or change the release channel for sand updates.',
  input: updateInput,
  parts: [
    {
      feature: 'pcs',
      fields: ['pc'],
      description: 'Targets another PC when pc is set; update other PCs before this one.',
    },
  ],
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runUpdate,
}

const offerUpdateTools = (registry: McpTools) => joinDisposers(registry.group(GROUP), registry.register(updateTool))

export { offerUpdateTools, updateTool }
