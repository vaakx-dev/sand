import { plural } from './plural'

export function lengthError({ input, maximum }: { input?: unknown; maximum: number | bigint }) {
  if (typeof input !== 'string') return
  return `${input.length} characters (max ${maximum}); trim ${plural(input.length - Number(maximum), 'character')}.`
}
