import { timestamp } from '@sand/util'
import type { z } from 'zod'
import type { BotWatch, BotWatchKind } from './contract'

type Schema = z.core.JSONSchema._JSONSchema

const typeOf = (schema: Schema): string => {
  if (typeof schema === 'boolean') return 'any'
  if (schema.enum) return `one of ${schema.enum.join(', ')}`
  if (schema.items && !Array.isArray(schema.items)) return `list of ${typeOf(schema.items)}`
  return [schema.type ?? 'any'].flat().join(' or ')
}

const fieldLine = (name: string, schema: Schema, required: boolean) => {
  const kind = [typeOf(schema), !required && 'optional', typeof schema === 'object' && schema.default !== undefined && `default ${JSON.stringify(schema.default)}`]
  const about = typeof schema === 'object' && schema.description ? `: ${schema.description}` : ''
  return `  - ${name} (${kind.filter(Boolean).join(', ')})${about}`
}

const kindText = ({ kind, label, description, input: { properties = {}, required = [] } }: BotWatchKind) => {
  const fields = Object.entries(properties).map(([name, schema]) => fieldLine(name, schema, required.includes(name)))
  return [`- ${kind} (${label}): ${description}`, ...(fields.length ? fields : ['  No fields.'])].join('\n')
}

const kindsText = (kinds: BotWatchKind[]) => (kinds.length ? kinds.map(kindText).join('\n') : 'No watch kinds.')

const optionsText = ({ filter, pace, fresh }: BotWatch) => {
  const options = [
    filter?.include && `include /${filter.include}/`,
    filter?.exclude && `exclude /${filter.exclude}/`,
    pace?.cooldownMinutes && `cooldown ${pace.cooldownMinutes} min`,
    pace?.wakesPerHour && `at most ${pace.wakesPerHour} wakes an hour`,
    fresh && 'fresh',
  ].filter(Boolean)
  return options.length ? `  Options: ${options.join(', ')}` : undefined
}

const watchText = (watch: BotWatch) => {
  const { id, bot, label, kindLabel, target, instructions, job, info = {}, changed, error } = watch
  const head = [`${id} "${label}" for bot ${bot}${job ? `, job ${job}` : ''}: ${kindLabel} ${target}`, changed !== undefined && `changed ${timestamp(changed)}`].filter(Boolean).join('; ')
  const details = Object.entries(info).map(([key, value]) => `  ${key}: ${value}`)
  return [head, ...details, optionsText(watch), error && `  Error: ${error}`, `  Instructions: ${instructions}`].filter(Boolean).join('\n')
}

const watchesText = (watches: BotWatch[]) => (watches.length ? watches.map(watch => `- ${watchText(watch)}`).join('\n') : 'No watches.')

export { kindsText, watchesText, watchText }
