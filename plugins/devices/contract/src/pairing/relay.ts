import { request, type } from '@sand/host-hub/contract'
import { joinRequestSchema, pairSettledSchema } from '../schemas'
import type { PairSettled } from './types'

export const pairRelay = request('pair.relay', {
  input: z => z.object({ requests: z.array(joinRequestSchema(z)), settled: z.array(pairSettledSchema(z)) }),
  output: type<void>(),
  callers: 'pc',
})

export const pairDecide = request('pair.decide', {
  input: z => z.object({ id: z.string().min(1), outcome: z.enum(['approved', 'denied']), by: z.string().min(1) }),
  output: type<PairSettled>(),
  callers: 'pc',
})
