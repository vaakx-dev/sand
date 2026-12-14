import { settings } from '@sand/settings/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import type { ThemeModel } from '../model'
import { themeItems } from './items'

const page = 'theme'

const appearanceLabel = (mode: string | undefined) => {
  if (mode === 'light') return 'Light'
  if (mode === 'dark') return 'Dark'
  return 'System'
}

export const themeSettings = (model: ThemeModel) =>
  definePlugin({
    name: 'themes-settings',
    description: 'Settings › Theme: light, dark or follow the system, custom CSS, or reset to sand’s look',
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
                summary: () => appearanceLabel(model.saved.get()?.mode),
                body: () => import('./page').then(({ themePage }) => () => themePage(model, { css: () => found.open(`${page}-css`) })),
              }),
              found.page({
                id: `${page}-css`,
                label: 'Custom CSS',
                parent: page,
                group: 'everyday',
                body: () => import('./css').then(({ cssPage }) => () => cssPage(model)),
              }),
            )
          : undefined,
      )
    },
  })
