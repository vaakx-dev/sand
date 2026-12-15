import { sig } from '@sand/reactive'
import type { SandThemeMode } from '@sand/ui'
import { lightScheme } from '@sand/ui-theme/contract'
import { createApp, inspectorPlugin, scopeError } from 'drydock'
import { createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { deferredLoaders, extensions, problems } from 'sand:extensions'
import { stageRoot } from '../contract'
import { SandApp } from './app'
import { mountExtensions } from './extensions'
import { reloadOnNewBuild } from './reload'
import { paintPage } from './theme'
import { registerWorker } from './worker'

document.documentElement.style.overscrollBehavior = 'none'
document.body.style.overscrollBehavior = 'none'

const stage = document.createElement('div')
stage.id = 'stage'
Object.assign(stage.style, {
  position: 'fixed',
  inset: '0',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'auto',
  overscrollBehavior: 'contain',
})
document.body.appendChild(stage)

const initialMode: SandThemeMode = matchMedia(lightScheme).matches ? 'light' : 'dark'
document.documentElement.dataset.sandTheme = initialMode
const themeMode = sig<SandThemeMode>(initialMode)
const stageContent = sig<ReactNode>(null)

const root = createRoot(stage)
root.render(createElement(SandApp, { themeMode, content: stageContent }))

registerWorker()
const ctx = createApp()
ctx.on(scopeError, (scope, error) => console.error(`[${scope.name}]`, error))
ctx.plugin(inspectorPlugin)
ctx.provide(stageRoot, {
  mount(node) {
    stageContent.set(node)
    return () => {
      if (stageContent.get() === node) stageContent.set(null)
    }
  },
})
paintPage(ctx, themeMode)
reloadOnNewBuild(ctx, new URL(import.meta.url).pathname)
mountExtensions(ctx, extensions, deferredLoaders)
for (const problem of problems) console.error(problem)
Object.assign(window, { sand: ctx })
