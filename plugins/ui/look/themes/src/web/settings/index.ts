import { settings } from '@sand/settings/contract'
import { kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import type { ThemeModel } from '../model'
import { themeItems } from './items'

const page = 'theme'

export const themeSettings = (model: ThemeModel) =>
  definePlugin({
    name: 'themes-settings',
    description: 'Settings › Theme: light, dark or follow the system, custom CSS, or reset to sand’s look',
    inject: { kit },
    apply(ctx) {
      ctx.watch(settings, found =>
        found
          ? joinDisposers(
              found.page({
                id: page,
                label: 'Theme',
                icon: 'monitor',
                group: 'everyday',
                order: 10,
                items: themeItems,
                body: () => import('./page').then(({ themePage }) => () => themePage(ctx.kit, model, { css: () => found.open(`${page}-css`) })),
              }),
              found.page({ id: `${page}-css`, label: 'Custom CSS', parent: page, group: 'everyday', body: () => import('./css').then(({ cssPage }) => () => cssPage(ctx.kit, model)) }),
            )
          : undefined,
      )
    },
  })
