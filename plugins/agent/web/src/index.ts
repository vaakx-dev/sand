import { paths } from '@sand/paths/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { Installer } from './browser/install'
import { startChrome, startObscura } from './browser/process'
import { WarmBrowser } from './browser/warm'
import { group, webTools } from './tool'

export default definePlugin({
  name: 'web',
  description: 'Search the web and read pages as markdown',
  inject: { tools, paths },
  apply(ctx) {
    const report = (error: unknown) => ctx.report(error)
    const installer = new Installer(ctx.paths.home, report)
    const obscura = new WarmBrowser(async () => {
      const executable = await installer.executable()
      if (executable) return startObscura(executable)
    }, report)
    const chrome = new WarmBrowser(startChrome, report)
    ctx.effect(() => async () => {
      await Promise.all([obscura.close(), chrome.close(), installer.close()])
    })
    ctx.effect(() => ctx.tools.group({ name: group, label: 'Web', summary: 'search the web and read pages as markdown', load: 'always' }))
    ctx.effect(() => joinDisposers(...webTools([obscura.visit, chrome.visit]).map(tool => ctx.tools.register(tool))))
  },
})
