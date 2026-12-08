import type { Effort } from '@sand/accounts/contract'
import type { Use } from '@sand/model/contract'
import { service } from 'drydock'
import type { z } from 'zod'

export interface AskRequest {
  system: string
  prompt: string
  session?: string
  use: Use
  effort?: Effort
  signal?: AbortSignal
}

export interface Ask {
  text(request: AskRequest): Promise<string>
  json<S extends z.ZodType>(request: AskRequest, schema: S): Promise<z.infer<S>>
}

export const ask = service<Ask>('ask')
