import { definePlugin } from 'drydock'
import { kit } from './contract'
import { kit as kitImpl } from './kit'

export default definePlugin({
  name: 'kit',
  description: "Sand's buttons, menus, sheets, rows, marks and icons for other extensions to draw with",
  apply(ctx) {
    ctx.provide(kit, kitImpl)
  },
})
