import { botMemoryChangeWire, botMemoryDream, botMemoryRead, botMemoryWrite } from '@sand/bot-memory/contract'
import { wireHello } from '@sand/devices-contract'
import { joinDisposers, plural } from '@sand/util'
import { derive, div, dynamicChild, list, show, sig } from '@vaakx-dev/vrui'
import type { JobsParts } from '../jobs/parts'
import { momentOf } from '../jobs/runs'
import type { Parts } from '../parts'

interface Episode {
  date: string
  text: string
}

interface BotMemory {
  content: string
  etag: string
  episodes: Episode[]
  lastDream?: number
}

const MEMORY_LIMIT = 64_000
const MEMORY_NOTE = 'What this bot remembers across conversations.'
const MEMORY_PLACEHOLDER = 'Notes, preferences, and facts this bot should keep in mind.'

const dreamNote = (lastDream: number | undefined) => (lastDream ? `Last consolidated ${momentOf(lastDream)}` : 'Not consolidated yet.')

const documentView = (text: string) => div({ class: 'whitespace-pre-wrap wrap-anywhere leading-relaxed' }, text)

const episodeCard = (kit: Parts['ctx']['kit'], episode: Episode) =>
  div(
    { class: 'flex min-w-0 flex-col gap-1.5 rounded-lg border border-neutral-800 p-3 text-sm text-neutral-100' },
    kit.monoMeta(episode.date),
    documentView(episode.text.trim()),
  )

const memoryEditor = (parts: Parts, memory: () => BotMemory | undefined, write: (content: string, etag: string) => Promise<unknown>) => {
  let base = ''
  return parts.ctx.kit.editable({
    title: 'MEMORY.md',
    note: MEMORY_NOTE,
    text: () => memory()?.content ?? '',
    view: documentView,
    empty: 'Nothing saved in MEMORY.md yet.',
    onEdit: () => {
      base = memory()?.etag ?? ''
    },
    save: content => write(content, base),
    rows: 14,
    maxLength: MEMORY_LIMIT,
    placeholder: MEMORY_PLACEHOLDER,
  })
}

const episodesSection = (parts: Parts, memory: () => BotMemory | undefined, dreaming: () => boolean, consolidate: () => void) => {
  const { kit } = parts.ctx
  const episodes = () => memory()?.episodes ?? []
  const action = show(
    () => episodes().length > 0,
    () => kit.quietButton({ size: 'sm', disabled: dreaming, onClick: consolidate }, () => (dreaming() ? 'Consolidating…' : 'Consolidate now')),
  )
  return kit.pageSection(
    { title: 'Recent episodes', note: () => dreamNote(memory()?.lastDream), action },
    show(
      () => !episodes().length,
      () => kit.emptyState({ text: 'No recent episodes.' }),
    ),
    list(
      derive(episodes),
      episode => episode.date,
      episode => dynamicChild(episode, current => episodeCard(kit, current)),
      div({ class: 'flex min-w-0 flex-col gap-3' }),
    ),
  )
}

const memoryView = ({ parts, bot }: Pick<JobsParts, 'parts' | 'bot'>) => {
  const { ctx } = parts
  const { kit, wire } = ctx
  const memory = sig<BotMemory | undefined>(undefined)
  const dreaming = sig(false)

  const load = () => {
    if (!wire.ready()) return
    void wire.call(botMemoryRead, { bot }).then(
      found => memory.set(found),
      error => ctx.report(error),
    )
  }

  const write = async (content: string, etag: string) => {
    const saved = await wire.call(botMemoryWrite, { bot, content, ...(etag && { etag }) })
    memory.update(current => (current ? { ...current, content, etag: saved.etag } : current))
  }

  const consolidate = async () => {
    dreaming.set(true)
    try {
      const result = await parts.toasts.attempt('Couldn’t consolidate memory', () => wire.call(botMemoryDream, { bot }))
      if (!result) return
      load()
      if (result.archived > 0) parts.toasts.show({ tone: 'neutral', title: `Consolidated ${plural(result.archived, 'episode')}` })
    } finally {
      dreaming.set(false)
    }
  }

  const bind = () => {
    load()
    return joinDisposers(
      ctx.on(wireHello, load),
      wire.on(botMemoryChangeWire, changed => {
        if (changed.bot === bot) load()
      }),
    )
  }

  return kit.pageBody(
    {},
    div(
      { class: 'flex min-w-0 flex-col gap-10', onMount: bind },
      show(
        () => memory.get() === undefined,
        () => kit.loadingState(),
      ),
      show(
        () => memory.get() !== undefined,
        () =>
          div(
            { class: 'flex min-w-0 flex-col gap-10' },
            memoryEditor(parts, () => memory.get(), write),
            episodesSection(parts, () => memory.get(), () => dreaming.get(), () => void consolidate()),
          ),
      ),
    ),
  )
}

export { memoryView }
