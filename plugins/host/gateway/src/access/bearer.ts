import { connectionLog } from '@sand/host-hub/contract'
import { bearerToken } from '@sand/util/host'
import type { RouteCaller } from '../contract'
import type { Sessions } from './sessions'

export const createBearer =
  (sessions: Pick<Sessions, 'caller'>) =>
  (request: Request): RouteCaller | undefined => {
    const token = bearerToken(request)
    if (!token) return undefined
    const caller = sessions.caller(token)
    if (!caller) connectionLog('gateway.auth.rejected', { reason: 'session' })
    return caller
  }
