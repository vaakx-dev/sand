import { owned } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { kit } from './contract'
import { kit as kitImpl } from './kit'
import { guardTouches } from './menus/press'

export default definePlugin({
  name: 'kit',
  description: "Sand's buttons, menus, sheets, rows, marks and icons for other extensions to draw with",
  apply(ctx) {
    owned(ctx, guardTouches)
    ctx.provide(kit, kitImpl)
  },
})
