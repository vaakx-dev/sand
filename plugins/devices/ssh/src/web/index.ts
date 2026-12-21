import { kit } from '@sand/ui-kit/contract'
import { pcs, wire, wireHello } from '@sand/devices-contract'
import { settings } from '@sand/settings/contract'
import { sig } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { type SshState, sshDisconnect, sshHostsChange, sshMachines, sshState, sshStateChange } from '../contract'
import { attempts } from './attempt'

export default definePlugin({
  name: 'devices-ssh',
  description:
    'SSH hosts on the page: keeps the home PC’s SSH hosts and machines fresh, and connects or reconnects one from its section in Devices settings, asking for passwords and host keys when the caller doesn’t',
  inject: { wire, pcs, kit },
  apply(ctx) {
    const state = sig<SshState>({ hosts: [], machines: [] })
    let loaded = false
    let loading = false
    let needed = false
    let mounted = 0

    const set = (next: SshState) => {
      state.set(next)
      ctx.emit(sshHostsChange)
    }

    const load = () => {
      if (loading || !ctx.wire.ready()) return
      loading = true
      void ctx.wire
        .call(sshState, {})
        .then(
          next => {
            loaded = true
            set(next)
          },
          error => ctx.report(error),
        )
        .finally(() => {
          loading = false
        })
    }

    const ensure = () => {
      needed = true
      if (!loaded) load()
    }

    ctx.effect(() =>
      ctx.wire.on(sshStateChange, next => {
        loaded = true
        set(next)
      }),
    )
    ctx.on(wireHello, () => {
      if (mounted > 0) load()
      else if (needed && !loaded) load()
      else loaded = false
    })

    const machines = {
      hosts: () => {
        ensure()
        return state.get().hosts
      },
      machines: () => {
        ensure()
        return state.get().machines
      },
      disconnect: (pc: string) => ctx.wire.call(sshDisconnect, { pc }),
      ...attempts({ ctx, wire: ctx.wire, pcs: ctx.pcs, prompt: async (prompt, signal) => (await import('./prompt')).askSheet(ctx)(prompt, signal) }),
    }
    ctx.provide(sshMachines, machines)
    ctx.watch(settings, found =>
      found?.section({
        page: 'devices',
        id: 'ssh',
        order: 10,
        items: [{ id: 'ssh', label: 'SSH', keywords: ['ssh host', 'remote machine', 'server', 'user@host'] }],
        body: () =>
          import('./section').then(({ sshSection }) => () => {
            ensure()
            return sshSection(ctx.kit, machines, state, () => {
              mounted++
              ensure()
              return () => {
                mounted--
              }
            })
          }),
      }),
    )
  },
})
