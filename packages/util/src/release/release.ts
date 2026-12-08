import { z } from 'zod'
import { stampSchema } from './stamp'

const SHA256_HEX = /^[0-9a-f]{64}$/i

const releaseManifestSchema = z.object({
  tag: z.string().min(1),
  name: z.string().min(1),
  publishedAt: z.number(),
  build: stampSchema,
  bundle: z.object({
    size: z.number().int().nonnegative(),
    sha256: z.string().regex(SHA256_HEX).optional(),
  }),
  catalog: z.boolean().optional(),
  android: z
    .object({
      sha256: z.string().regex(SHA256_HEX).optional(),
    })
    .optional(),
})

type ReleaseManifest = z.output<typeof releaseManifestSchema>

function parseReleaseManifest(value: unknown): ReleaseManifest | undefined {
  const parsed = releaseManifestSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export { parseReleaseManifest, releaseManifestSchema, type ReleaseManifest }
