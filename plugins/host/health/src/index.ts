import { hostOptions } from '@sand/host-daemon/contract'
import { hostBuild } from '@sand/host-dist/contract'
import { hub } from '@sand/host-hub/contract'
import { runtimes } from '@sand/host-runtimes/contract'
import { definePlugin } from 'drydock'
import { createHealthCheck } from './check'
import { hostHealth, hostHealthRequest } from './contract'

export default definePlugin({
  name: 'host-health',
  description: 'Checks that this PC runs sand properly',
  inject: { hostOptions, runtimes, hub },
  apply(ctx) {
    const check = createHealthCheck(ctx.runtimes, ctx.hostOptions.home, async () => ctx.get(hostBuild)?.info())
    ctx.provide(hostHealth, check)
    ctx.effect(() => ctx.hub.handle(hostHealthRequest, () => check.check()))
  },
})
