import { schema } from '@sand/host-hub/contract'

export const resourceRules = 'Commands start immediately in parallel. Use resource only for exclusive benchmarks or hardware; a busy resource fails immediately instead of waiting.'

export const resourceInput = schema(z => z.string().trim().min(1).max(200).optional().describe(
  'Exclusive lock name shared across this Sand home. ' + resourceRules,
))

export const launchInput = schema(z => z.object({
  id: z.string().min(1),
  command: z.string(),
  cwd: z.string(),
  conversation: z.string(),
  label: z.string(),
  origin: z.string().optional(),
  resource: resourceInput(z),
  argv: z.array(z.string()).min(1),
  verbatim: z.boolean(),
}))
