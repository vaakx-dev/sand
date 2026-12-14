import { planChangeWire, planRead } from '@sand/agent-plan/contract'
import { wire, wireHello } from '@sand/devices-contract'
import { featureState, type FeatureState } from '@sand/features/contract'
import type { SavedFolder } from '@sand/folders/contract'
import { diffView, type DiffView } from '@sand/git-diff-view/contract'
import { pullOpened } from '@sand/github/contract'
import { logbookChanged } from '@sand/logbook/contract'
import { markdown, type Markdown } from '@sand/markdown/contract'
import { hasMemory } from '@sand/memory/contract'
import { pulse, sig, type Sig, stored, untrack, wireValues } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import type { SandThemeMode } from '@sand/ui'
import { kit } from '@sand/ui-kit/contract'
import { shell, type Subject } from '@sand/ui-shell/contract'
import { type Theme, theme } from '@sand/ui-theme/contract'
import { byOrder } from '@sand/util'
import { agents, savedFolders, threads } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { AgentsTabView } from './agents/agents-tab'
import { agentsStore } from './agents/store'
import type { ActionId, GitFacts } from './changes/actions'
import { ChangesTabView } from './changes/changes-tab'
import type { Failure } from './changes/header'
import { liveChanges } from './changes/live'
import { gitModel } from './changes/model'
import { stepsFor } from './changes/steps'
import { panel, type PanelTab, tasksPanel, type TasksSection } from './contract'
import { LogbookTabView } from './logbook/logbook-tab'
import { MemoryTabView } from './memory/memory-tab'
import { agentMemories } from './memory/store'
import { mountPanelBody, mountPanelHead, type PanelParts } from './panel-view'
import { createCommandsModel } from './plan/commands'
import { PlanTabView } from './plan/plan-tab'

const modeOf = (found: Theme | undefined): SandThemeMode => (found?.mode === 'light' ? 'light' : 'dark')

const normalizePath = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

const folderForCwd = (folders: SavedFolder[], cwd: string | undefined): string | undefined => {
  if (!cwd) return undefined
  const target = normalizePath(cwd)
  let bestId: string | undefined
  let bestLength = -1
  for (const folder of folders) {
    for (const root of Object.values(folder.folders)) {
      const normalized = normalizePath(root)
      if (!normalized) continue
      const matches = target === normalized || target.startsWith(`${normalized}/`)
      if (matches && normalized.length > bestLength) {
        bestId = folder.id
        bestLength = normalized.length
      }
    }
  }
  return bestId
}

export default definePlugin({
  name: 'panel',
  description: "A full-height panel at a chat's right with Tasks, Changes, Agents, Memory, Logbook, and plugin-contributed tabs",
  inject: { kit, shell, wire },
  apply(ctx) {
    const themeMode = sig<SandThemeMode>(modeOf(ctx.get(theme)))
    ctx.watch(theme, found => themeMode.set(modeOf(found)))

    const features = sig<FeatureState | undefined>(undefined)
    ctx.watch(featureState, found => features.set(found))
    const featureOn = (id: string, fallback = true): boolean => {
      const state = features.get()
      return state ? Boolean(state.on(id) ?? fallback) : fallback
    }

    const md = sig<Markdown | undefined>(undefined)
    ctx.watch(markdown, found => md.set(found))

    const diffs = sig<DiffView | undefined>(undefined)
    ctx.watch(diffView, found => diffs.set(found))

    const tabs = sig<PanelTab[]>([])
    const picked = stored('sand.panel.tab', '')
    const shownTabs = (subject: Subject) => tabs.get().filter(tab => tab.shows(subject)).toSorted(byOrder)
    const activeOf = (subject: Subject) => {
      const shown = shownTabs(subject)
      return shown.find(tab => tab.id === picked.get()) ?? shown[0]
    }

    const addTab = (tab: PanelTab) => {
      tabs.update(all => [...all, tab])
      return () => tabs.update(all => all.filter(other => other !== tab))
    }

    const notices = toastsOf(ctx)

    const sections = sig<TasksSection[]>([])
    const commands = createCommandsModel(ctx)
    const plans = wireValues(ctx, ctx.wire, {
      key: (agent: string) => agent,
      read: agent => ctx.wire.call(planRead, { agent }),
      change: planChangeWire,
      changed: payload => payload,
    })

    ctx.effect(() =>
      addTab({
        id: 'plan',
        label: 'Tasks',
        icon: 'list-checks',
        order: 20,
        shows: subject => featureOn('plan-tab') && !subject.draft && Boolean(md.get()),
        render: subject => {
          const foundMd = md.get()
          if (!foundMd) return null
          return <PlanTabView deps={{ kit: ctx.kit, markdown: foundMd, wire: ctx.wire, plans, commands, sections }} subject={subject} />
        },
      }),
    )

    const changesOf = liveChanges(ctx, ctx.wire)
    const git = gitModel(ctx, ctx.wire)
    const titleOf = ({ session }: Subject, { local }: GitFacts) =>
      ctx.get(threads)?.get(session)?.info.title.trim() || (local.branch ? `Changes on ${local.branch}` : 'Changes')

    const runGitAction = (subject: () => Subject, busy: Sig<string | undefined>) => async (id: ActionId, failure: Failure) => {
      const current = untrack(subject)
      const facts = untrack(() => git.factsOf(current))
      const { session, device, cwd } = current
      if (!facts || !cwd) return
      const step = stepsFor({
        wire: ctx.wire,
        place: { session, device, cwd },
        facts,
        title: titleOf(current, facts),
        opened: pull => {
          if (facts.local.branch) git.opened({ device, cwd, branch: facts.local.branch }, pull)
          ctx.emit(pullOpened, session, pull)
          ctx.kit.openTab(pull.url)
        },
        open: ctx.kit.openTab,
      })[id]
      busy.set(step.busy)
      try {
        const done = await step.run()
        notices.show({ tone: 'success', ...done })
      } catch (error) {
        if (failure === 'raise') throw error
        notices.error(step.failed, error, { id: `panel-changes:${id}` })
      } finally {
        busy.set(undefined)
      }
    }

    const gitHeaderModel = { factsOf: git.factsOf, renew: git.renew, run: runGitAction }

    ctx.effect(() =>
      addTab({
        id: 'changes',
        label: 'Changes',
        icon: 'file-diff',
        order: 30,
        shows: subject =>
          featureOn('git') &&
          Boolean(diffs.get()) &&
          !subject.draft &&
          (git.factsOf(subject) !== undefined || (changesOf(subject)?.files.length ?? 0) > 0),
        render: subject => {
          const foundDiff = diffs.get()
          if (!foundDiff) return null
          return <ChangesTabView deps={{ kit: ctx.kit, diffView: foundDiff, changesOf, header: gitHeaderModel }} subject={subject} />
        },
      }),
    )

    ctx.watch(agents, foundAgents => {
      if (!foundAgents) return
      const store = agentsStore(Object.assign(Object.create(ctx), { wire: ctx.wire, agents: foundAgents }))
      return addTab({
        id: 'agents',
        label: 'Agents',
        icon: 'users',
        order: 10,
        shows: subject => featureOn('agents-tab') && !subject.draft && store.childCount(subject.session) > 0,
        render: subject => (
          <AgentsTabView
            parts={{
              kit: ctx.kit,
              shell: ctx.shell,
              store,
              toasts: notices,
              parentId: subject().session,
            }}
          />
        ),
      })
    })

    const memories = agentMemories(ctx)
    const memoryAgentOf = ({ session, draft }: Subject): string | undefined => {
      if (draft) return undefined
      const role = memories.role(session)
      return role && hasMemory(role) ? session : undefined
    }

    ctx.effect(() =>
      addTab({
        id: 'memory',
        label: 'Memory',
        icon: 'brain',
        order: 7,
        shows: subject => featureOn('memory-tab') && featureOn('memory') && memoryAgentOf(subject) !== undefined,
        render: subject => {
          const agentId = memoryAgentOf(subject())
          if (!agentId) return null
          return <MemoryTabView parts={{ memories, toasts: notices, agentId }} />
        },
      }),
    )

    const logbookPulse = pulse(ctx, [wireHello])
    ctx.effect(() => ctx.wire.on(logbookChanged, logbookPulse.bump))

    ctx.effect(() =>
      addTab({
        id: 'logbook',
        label: 'Logbook',
        icon: 'book',
        order: 20,
        shows: () => featureOn('logbook', false) && Boolean(md.get()) && Boolean(ctx.get(savedFolders)),
        render: subject => {
          const foundMd = md.get()
          const folders = ctx.get(savedFolders)
          if (!foundMd || !folders) return null
          return (
            <LogbookTabView
              parts={{
                kit: ctx.kit,
                markdown: foundMd,
                wire: ctx.wire,
                report: error => ctx.report(error),
                version: () => logbookPulse.version.get(),
                home: () => folderForCwd(folders.active(), subject().cwd),
                projects: () => folders.active().map(folder => ({ id: folder.id, name: folder.name })),
                projectName: id => folders.get(id)?.name,
              }}
            />
          )
        },
      }),
    )

    const parts: PanelParts = {
      kit: ctx.kit,
      shell: ctx.shell,
      themeMode,
      shownTabs,
      activeOf,
      pick: tabId => picked.set(tabId),
    }

    ctx.effect(() =>
      ctx.shell.aside({
        id: 'panel',
        kind: 'panel',
        label: 'Side panel',
        icon: 'panel',
        order: 20,
        shows: route => {
          const subject = ctx.shell.subjectOf(route)
          return subject ? shownTabs(subject).length > 0 : false
        },
        head: route => mountPanelHead(parts, route),
        render: route => mountPanelBody(parts, route),
      }),
    )

    ctx.provide(panel, {
      tab: addTab,
      show(tab) {
        picked.set(tab)
        ctx.shell.showAside('panel', true)
      },
      showing: (tab, subject) => ctx.shell.asideOpen('panel') && activeOf(subject)?.id === tab,
    })

    ctx.provide(tasksPanel, {
      section(section) {
        sections.update(all => [...all, section])
        return () => sections.update(all => all.filter(other => other !== section))
      },
    })
  },
})
