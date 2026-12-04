import { peers, thisPc } from '@sand/devices-contract'
import { gitRunner } from '@sand/git-runner/contract'
import { hostOptions } from '@sand/host-daemon/contract'
import { hub } from '@sand/host-hub/contract'
import { definePlugin } from 'drydock'
import { homedir } from 'node:os'
import { sep } from 'node:path'
import { projectsChange } from './contract'
import { iconSync } from './icons/sync'
import { manageRequests } from './manage/requests'
import { seedSandHome } from './registry/home'
import { createProjectLister } from './registry/list'
import { createRegistry } from './registry/registry'
import { projectRequests } from './registry/requests'
import { projectRoot } from './registry/root'
import { projectStore } from './registry/store'
import { projectSync } from './sync'

export default definePlugin({
  name: 'project',
  description: 'The project registry, its icons and its sync with paired PCs',
  inject: { hostOptions, hub, thisPc },
  async apply(ctx) {
    const { home } = ctx.hostOptions
    const device = ctx.thisPc.id
    const report = (error: unknown) => ctx.report(error)
    const store = await projectStore(home)
    await seedSandHome(store, home, device).catch(report)
    const root = await projectRoot(home)
    const lister = createProjectLister()
    const list = () => lister.list(store.all(), { device, home: homedir(), sep, root: root.get() })
    const placeChanged = () => {
      lister.invalidate()
      ctx.hub.broadcast(projectsChange, list())
    }

    const git = () => ctx.get(gitRunner)
    const registry = createRegistry(store, device, { changed: () => changed(), pull: () => sync.pull(), git })
    const icons = iconSync({ registry, device, home, peers: () => ctx.get(peers), git, report })
    ctx.effect(() => icons.close)
    const sync = projectSync(ctx, registry)
    const changed = () => {
      sync.changed()
      icons.changed()
      placeChanged()
    }

    const pcs = () => [{ id: device, name: ctx.thisPc.name() }, ...(ctx.get(peers)?.list() ?? [])]
    const setups = [...projectRequests({ hub: ctx.hub, registry, list }), ...manageRequests({ hub: ctx.hub, registry, root, device, pcs, git, placeChanged })]
    for (const setup of setups) ctx.effect(setup)
    ctx.watch(gitRunner, found => {
      if (found) registry.refresh().catch(report)
    })
    icons.changed()
  },
})
