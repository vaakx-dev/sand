import type { Kit } from '@sand/ui-kit/contract'
import { div } from '@vaakx-dev/vrui'
import type { PluginsContext } from './context'
import { historySections } from './history/section'
import { versionsSource, type VersionsSource } from './history/source'
import { historyDetail, historyToggle } from './history/versions'
import { catalogSection } from './library/catalog'
import { reportSource, type ReportSource } from './library/report'
import type { RowActions } from './library/row'
import { librarySource, type LibrarySource } from './library/source'
import { changesSection } from './sync/changes'
import { installedSection } from './sync/installed'
import { syncSource, type SyncSource } from './sync/source'

export interface PageSources {
  sync: SyncSource
  library: LibrarySource
  versions: VersionsSource
  report: ReportSource
}

const rowActions = (kit: Kit, { library, versions, report }: PageSources): RowActions => ({
  busy: () => library.busy.get() !== undefined,
  failure: report.failure,
  offNeeds: report.offNeeds,
  historyToggle: (key, open) => historyToggle(kit, versions, key, open),
  historyDetail: (key, open) => historyDetail(kit, versions, key, open),
  hasHistory: key => versions.targets.get().some(item => item.key === key && item.versions.length > 0),
  copy: versions.copy,
  customise: plugin => void library.customise(plugin.name),
  restore: plugin => library.restore(plugin.name),
  keep: plugin => library.keep(plugin.name),
})

export const pluginsPage = (kit: Kit, sources: PageSources): HTMLElement =>
  div(
    { class: 'flex flex-col gap-6' },
    changesSection(kit, sources.sync),
    catalogSection(kit, sources.library, rowActions(kit, sources)),
    historySections(kit, sources.versions),
    installedSection(kit, sources.sync),
  )

export const openPluginsPage = (ctx: PluginsContext) => {
  const sources: PageSources = {
    sync: syncSource(ctx),
    library: librarySource(ctx),
    versions: versionsSource(ctx),
    report: reportSource(ctx),
  }
  return () => pluginsPage(ctx.kit, sources)
}
