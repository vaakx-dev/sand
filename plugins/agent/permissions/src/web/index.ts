import { agents } from '@sand/web-client/contract'
import { waitLines } from '@sand/chat/contract'
import { inspector } from '@sand/inspector/contract'
import { pcs, wire, wireHello } from '@sand/devices-contract'
import { collectScope, disposeAll, owned, sig } from '@sand/reactive'
import { settings } from '@sand/settings/contract'
import { kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { createElement, useEffect, useMemo } from 'react'
import { type Mode, type PermissionSettings, permissionDeadline, permissionModeSet, permissionRuleRemove, permissionSettings, settingsWire } from '../contract'
import { createModeState, modeRow, type Place } from './mode'
import { createModel } from './model'
import { permissionLine } from './line'
import { permissionItems } from './items'

export default definePlugin({
  name: 'permissions-web',
  description: "Permission questions in the chat, the thread's permission mode in its details card, and the Permissions settings page with bots' modes, the question deadline, saved rules and recent decisions",
  inject: { wire, pcs, kit, agents },
  apply(ctx) {
    const { kit } = ctx
    const report = (error: unknown) => ctx.report(error)
    const model = owned(ctx, () => createModel(ctx, ctx))
    ctx.watch(waitLines, found => found?.add(permissionLine(kit, model)))

    ctx.watch(inspector, found =>
      found?.row({
        id: 'permissions',
        group: 'place',
        order: 30,
        shows: subject => !subject.draft,
        render: subject => {
          const place = (): Place => ({ conversation: subject().session, pc: subject().device })
          const control = createModeState(ctx.wire, place, report)
          return modeRow(kit, control)
        },
      }),
    )

    const saved = sig<PermissionSettings | undefined>(undefined)
    const keep = (call: Promise<PermissionSettings>) => void call.then(value => saved.set(value), report)
    const sync = () => keep(ctx.wire.call(permissionSettings, {}))
    const page = {
      kit,
      settings: saved,
      bots: () => ctx.agents.byRole('bot'),
      setBot: (bot: string, mode: Mode) => void ctx.wire.call(permissionModeSet, { id: bot, mode }).catch(report),
      setDeadline: (minutes: number) => keep(ctx.wire.call(permissionDeadline, { minutes })),
      removeRule: (id: string) => keep(ctx.wire.call(permissionRuleRemove, { id })),
    }
    ctx.watch(settings, found => found?.page({
      id: 'permissions', label: 'Permissions', icon: 'shield', group: 'agents', order: 24, items: permissionItems,
      body: async () => {
        const { permissionsPage } = await import('./page')
        function PermissionsBody() {
          const view = useMemo(() => collectScope(() => permissionsPage(page)), [])
          useEffect(() => {
            if (ctx.wire.ready()) sync()
            return joinDisposers(
              ctx.on(wireHello, sync),
              ctx.wire.on(settingsWire, value => saved.set(value)),
              () => disposeAll(view.scope),
            )
          }, [view])
          return view.value
        }
        return () => createElement(PermissionsBody)
      },
    }))
  },
})
