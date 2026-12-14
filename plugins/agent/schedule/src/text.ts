import { type LastRun, systemZone } from '@sand/schedules/contract'
import { clip, timestamp } from '@sand/util'
import type { z } from 'zod'
import type { RoutineScheduleItem, ScheduleItem, ScheduleWatchKind, WatchScheduleItem } from './contract'
import { timeIn, timingText, zoneOf } from './time'

type JsonSchema = z.core.JSONSchema._JSONSchema

interface ListFormat {
  verbose?: boolean
  total?: number
}

const PREVIEW_LIMIT = 80

function previewOf(text: string) {
  return clip(text.replace(/\s+/g, ' ').trim(), PREVIEW_LIMIT)
}

function lastText({ outcome, error, reason }: LastRun) {
  const why = error ?? reason
  return `last ${why ? `${outcome}: ${why}` : outcome}`
}

function routineLine({ id, agentId, name, check, fresh, when, paused, next, last }: RoutineScheduleItem) {
  return [
    `${id} [routine] "${name}" for agent ${agentId}: ${timingText(when)}`,
    next !== undefined && `next ${timeIn(next, zoneOf(when))}`,
    check && `only if \`${check}\` prints something`,
    fresh && 'fresh',
    paused && 'paused',
    last && lastText(last),
  ]
    .filter(Boolean)
    .join('; ')
}

function watchOptionsText({ filter, pace, fresh }: WatchScheduleItem) {
  const options = [
    filter?.include && `include /${filter.include}/`,
    filter?.exclude && `exclude /${filter.exclude}/`,
    pace?.cooldownMinutes && `cooldown ${pace.cooldownMinutes} min`,
    pace?.wakesPerHour && `at most ${pace.wakesPerHour} wakes an hour`,
    fresh && 'fresh',
  ].filter(Boolean)
  return options.length ? `  Options: ${options.join(', ')}` : undefined
}

function watchLine(item: WatchScheduleItem) {
  const { id, agentId, name, watchKindLabel, target, paused, changed } = item
  return [
    `${id} [watch] "${name}" for agent ${agentId}: ${watchKindLabel} ${target}`,
    paused && 'paused',
    changed !== undefined && `changed ${timestamp(changed)}`,
  ]
    .filter(Boolean)
    .join('; ')
}

function scheduleLine(item: ScheduleItem) {
  return item.kind === 'routine' ? routineLine(item) : watchLine(item)
}

function compactBlock(item: ScheduleItem) {
  const error = item.kind === 'watch' && item.error ? ` (error: ${previewOf(item.error)})` : ''
  return `- ${scheduleLine(item)}${error} — ${previewOf(item.instructions)}`
}

function scheduleBlock(item: ScheduleItem) {
  if (item.kind === 'routine') return `- ${routineLine(item)}\n  Instructions: ${item.instructions}`
  const details = Object.entries(item.info ?? {}).map(([key, value]) => `  ${key}: ${value}`)
  return [
    `- ${watchLine(item)}`,
    ...details,
    watchOptionsText(item),
    item.error && `  Error: ${item.error}`,
    `  Instructions: ${item.instructions}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function schemaType(schema: JsonSchema): string {
  if (typeof schema === 'boolean') return 'any'
  if (schema.enum) return `one of ${schema.enum.join(', ')}`
  if (schema.items && !Array.isArray(schema.items)) return `list of ${schemaType(schema.items)}`
  return [schema.type ?? 'any'].flat().join(' or ')
}

function fieldLine(name: string, schema: JsonSchema, required: boolean) {
  const details = [
    schemaType(schema),
    !required && 'optional',
    typeof schema === 'object' && schema.default !== undefined && `default ${JSON.stringify(schema.default)}`,
  ]
  const about = typeof schema === 'object' && schema.description ? `: ${schema.description}` : ''
  return `  - ${name} (${details.filter(Boolean).join(', ')})${about}`
}

function watchKindBlock({ kind, label, description, input: { properties = {}, required = [] } }: ScheduleWatchKind) {
  const fields = Object.entries(properties).map(([name, schema]) => fieldLine(name, schema, required.includes(name)))
  return [`- ${kind} (${label}): ${description}`, ...(fields.length ? fields : ['  No fields.'])].join('\n')
}

function scheduleListText(items: ScheduleItem[], { verbose = false, total = items.length }: ListFormat = {}) {
  const zone = systemZone()
  const format = verbose ? scheduleBlock : compactBlock
  const lines = [
    `Now: ${timeIn(Date.now(), zone)} (${zone}).`,
    ...(items.length ? items.map(format) : ['No schedules.']),
  ]
  if (total > items.length) lines.push(`Showing ${items.length} of ${total} schedules.`)
  return lines.join('\n')
}

function watchKindsText(kinds: ScheduleWatchKind[]) {
  return kinds.length ? kinds.map(watchKindBlock).join('\n') : 'No watch kinds available.'
}

export { scheduleLine, scheduleListText, watchKindsText }
