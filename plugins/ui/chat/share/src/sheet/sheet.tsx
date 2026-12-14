import type { Message } from '@sand/composer/contract'
import { useSignal, type Pulse } from '@sand/reactive'
import { DomNode, HybridNode } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import type { Shared } from '@sand/web/contract'
import { useMemo, useRef, useState } from 'react'
import type { ShareContext } from '../context'
import { newThreadPlace, recentPlaces, type Place } from '../places'
import { Previews } from './preview'

interface SheetParts {
  ctx: ShareContext
  changes: Pulse
  shared: Shared
}

const messageOf = (note: string, { text, files }: Shared): Message => ({
  text: [note, text].map(part => part.trim()).filter(Boolean).join('\n\n'),
  items: files,
})

function PlaceRow({ kit, place, choose, at }: { kit: Kit; place: Place; choose(place: Place): void; at?: number }) {
  const lead = useMemo(() => place.lead(), [place])
  const age = useMemo(() => at !== undefined && kit.age(at), [kit, at])
  return (
    <button type="button" className="ui-row group flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-3 px-2 py-1 text-left text-sm transition-colors hover:bg-neutral-800 touch:min-h-12" onClick={() => choose(place)}>
      <span className="inline-flex shrink-0 items-center justify-center text-neutral-400" style={{ width: 26, height: 26 }}><HybridNode value={lead} /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-sm font-medium text-neutral-200">{place.label}</span>
        {place.meta && <span className="min-w-0 truncate text-xs text-neutral-500">{place.meta}</span>}
      </span>
      <HybridNode value={age} />
    </button>
  )
}

function ShareBody({ ctx, changes, shared, close }: SheetParts & { close(): void }) {
  const { kit } = ctx
  const version = useSignal(changes.version)
  const note = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const search = useMemo(() => kit.icon('search', 'md'), [kit])
  const draft = useMemo(() => newThreadPlace(ctx), [ctx, version])
  const shown = useMemo(() => recentPlaces(ctx, ctx.agents.list(), query), [ctx, version, query])
  const choose = (place: Place) => {
    const message = messageOf(note.current?.value ?? '', shared)
    ctx.composer.send(place.open(), message)
    close()
  }
  return (
    <div className="flex flex-col gap-3">
      <Previews kit={kit} shared={shared} />
      <input ref={note} autoComplete="off" spellCheck={false} placeholder="Add a message (optional)" aria-label="Add a message" className="ui-input h-8 w-full min-w-0 px-3 text-sm text-neutral-100 outline-none placeholder:text-neutral-500 touch:min-h-8 touch:text-base" />
      <label className="ui-input flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-neutral-500 touch:min-h-8">
        <DomNode node={search} />
        <input enterKeyHint="search" autoComplete="off" spellCheck={false} placeholder="Search bots and threads" aria-label="Search bots and threads" value={query} onChange={event => setQuery(event.currentTarget.value)} className="min-w-0 flex-1 bg-transparent text-base text-neutral-100 outline-none placeholder:text-neutral-500 md:text-sm touch:text-base" />
      </label>
      <div className="-mx-2 flex flex-col">
        <PlaceRow kit={kit} place={draft} choose={choose} />
        <h2 className="ui-section-head flex min-w-0 items-center gap-2 px-2 pt-1 pb-1">Recent</h2>
        {shown.map(place => <PlaceRow key={place.id} kit={kit} place={place} at={place.at} choose={choose} />)}
        {!shown.length && <div className="px-2 py-4 text-center text-sm text-neutral-500">{query.trim() ? 'Nothing matches.' : 'No threads or bots yet.'}</div>}
      </div>
    </div>
  )
}

export const shareSheet = (parts: SheetParts): SheetSpec => ({ label: 'Send to sand', title: 'Send to sand', body: close => <ShareBody {...parts} close={close} /> })
