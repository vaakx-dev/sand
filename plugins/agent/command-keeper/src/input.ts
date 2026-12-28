import { schema } from '@sand/host-hub/contract'

export const capacityInput = schema(z => z.object({ concurrent: z.number().int().positive(), heavy: z.number().int().positive() }))

export const resourceInput = schema(z => z.string().trim().min(1).max(200).optional().describe(
  'Exclusive resource name. Use the same name for commands that must not overlap on this Sand home, such as a shared build directory.',
))

export const launchInput = schema(z => z.object({
  id: z.string().min(1),
  command: z.string(),
  cwd: z.string(),
  conversation: z.string(),
  label: z.string(),
  origin: z.string().optional(),
  resource: resourceInput(z),
  capacity: capacityInput(z),
  argv: z.array(z.string()).min(1),
  verbatim: z.boolean(),
}))
