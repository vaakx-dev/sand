import { type Addon, addonsInstall, addonsRemove, addonsSourceAdd, addonsSourceRemove, addonsUpdate, featuresList, featuresSet } from '@sand/features/contract'
import { runtimesSwapped } from '@sand/host-runtimes/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { changedText, choiceText } from './choice'
import { reloadNote } from './reloaded'

type AddonInput = z.output<typeof addonInput>

const ACTIONS = ['list', 'install', 'update', 'remove', 'set', 'source_add', 'source_remove'] as const

const READ_ACTIONS = new Set<AddonInput['action']>(['list'])

const GROUP = 'addons'

const SUMMARY =
  "list sand's add-ons, which give it abilities it doesn't have yet, install one when the user asks for something it does, update or remove them, and add or remove the sources they come from"

const addonInput = z.object({
  action: z.enum(ACTIONS).describe('The add-on operation to perform'),
  ids: z.array(z.string().min(1)).min(1).optional().describe('Add-on ids from list (for install, update, remove)'),
  changes: z.record(z.string(), z.boolean()).optional().describe('For set, feature ids mapped to true (on) or false (off)'),
  source: z.string().min(1).optional().describe('For source_add, a GitHub repo like owner/repo or add-on server host'),
  id: z.string().min(1).optional().describe('For source_remove, a source id from list'),
})

const groupOf = (ready: Addon[]): McpGroup => ({
  name: GROUP,
  label: 'sand add-ons',
  summary: ready.length ? `${SUMMARY}. Ready to install: ${ready.map(addon => addon.label).join(', ')}` : SUMMARY,
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

async function reloaded(call: McpToolContext['call'], changed: string) {
  const swap = await call(runtimesSwapped, {})
  return swap ? `${changed}\n\n${reloadNote(swap)}` : changed
}

async function runAddon(input: AddonInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list':
      return choiceText(await call(featuresList, {}))
    case 'install': {
      const ids = required(input.ids, 'ids')
      return reloaded(call, changedText('Installed', ids, await call(addonsInstall, { ids })))
    }
    case 'update': {
      const ids = required(input.ids, 'ids')
      return reloaded(call, changedText('Updated', ids, await call(addonsUpdate, { ids })))
    }
    case 'remove': {
      const ids = required(input.ids, 'ids')
      return reloaded(call, changedText('Removed', ids, await call(addonsRemove, { ids })))
    }
    case 'set': {
      const changes = required(input.changes, 'changes')
      return reloaded(call, changedText('Changed', Object.keys(changes), await call(featuresSet, { changes })))
    }
    case 'source_add': {
      const source = required(input.source, 'source')
      return `Added add-on source ${source}.\n\n${choiceText(await call(addonsSourceAdd, { source }))}`
    }
    case 'source_remove': {
      const id = required(input.id, 'id')
      await call(addonsSourceRemove, { id })
      return `Removed add-on source ${id}.`
    }
  }
}

const addonTool: McpTool<typeof addonInput> = {
  name: 'addon',
  description: 'List, install, update, remove, toggle, and configure sources for sand add-ons.',
  input: addonInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP,
  run: runAddon,
}

const offerAddonTools = (tools: McpTools) => joinDisposers(tools.group(groupOf([])), tools.register(addonTool))

const nameReadyAddons = (tools: McpTools, ready: Promise<Addon[]>) => {
  let ungroup: (() => void) | undefined
  let offered = true
  void ready.then(
    found => {
      if (offered) ungroup = tools.group(groupOf(found))
    },
    () => {},
  )
  return () => {
    offered = false
    ungroup?.()
  }
}

export { addonTool, nameReadyAddons, offerAddonTools }
