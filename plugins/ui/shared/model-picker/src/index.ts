import { models, modelsChange } from '@sand/web-client/contract'
import { owned, pulse } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { pickerButton } from './button'
import { modelCatalog } from './catalog'
import { modelPicker, type ModelPicker } from './contract'
import { inject, type Picker } from './deps'
import { modelMenu } from './model-menu'
import { modelPanel } from './panel/ModelPanel'
import { pcStatus } from './pcs'
import { resolve } from './resolve'

export default definePlugin({
  name: 'model-picker',
  description: 'The model picker: search, model sources, effort and fast mode in one panel, for the composer and settings',
  inject,
  apply(ctx) {
    const picker: Picker = {
      ctx,
      changes: pulse(ctx, [modelsChange], [models]),
      pcs: owned(ctx, () => pcStatus(ctx)),
      catalog: modelCatalog(ctx),
    }
    const service: ModelPicker = {
      panel: (target, close, options) => modelPanel(picker, target, close, options),
      button: (target, options) => pickerButton(picker, target, options),
      resolve: settings => resolve(ctx, settings),
      online: pc => picker.pcs.online(pc),
      menu: input => modelMenu(ctx.kit, input),
      catalog: picker.catalog,
    }
    ctx.provide(modelPicker, service)
  },
})
