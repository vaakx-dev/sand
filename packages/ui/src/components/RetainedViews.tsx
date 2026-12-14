import { collectScope, disposeAll, sig, useSignal } from '@sand/reactive'
import { useLayoutEffect, useRef, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

interface RetainedView<Options> {
  content: ReactElement
  activate(options: Options): () => void
  prepare?(): void
}

export function retainedViews<Options>(limit: number, create: (key: string) => RetainedView<Options>) {
  let next = 0
  function build(key: string) {
    const { value, scope } = collectScope(() => create(key))
    const host = document.createElement('div')
    host.style.display = 'contents'
    return { id: ++next, key, host, value, scope, active: false }
  }
  type Entry = ReturnType<typeof build>
  const entries = new Set<Entry>()
  const views = sig<Entry[]>([])
  let parking: HTMLDivElement | null = null

  function drop(entry: Entry) {
    entries.delete(entry)
    entry.host.remove()
    disposeAll(entry.scope)
  }

  function publish() {
    for (const entry of entries) {
      if (entries.size <= limit) break
      if (!entry.active) drop(entry)
    }
    views.set([...entries])
  }

  function Outlet({ name, options }: { name: string; options: Options }) {
    const outlet = useRef<HTMLDivElement>(null)
    useLayoutEffect(() => {
      const found = [...entries].find(entry => !entry.active && entry.key === name)
      const entry = found ?? build(name)
      if (found) entries.delete(found)
      entries.add(entry)
      entry.active = true
      outlet.current!.append(entry.host)
      if (!found) publish()
      const deactivate = entry.value.activate(options)
      return () => {
        deactivate()
        entry.active = false
        if (parking) parking.append(entry.host)
        else entry.host.remove()
        if (entries.size > limit) publish()
      }
    }, [name, options])
    return <div ref={outlet} className="contents" />
  }

  function Host() {
    const current = useSignal(views)
    return (
      <div
        hidden
        ref={node => {
          parking = node
        }}
      >
        {current.map(entry => createPortal(entry.value.content, entry.host, String(entry.id)))}
      </div>
    )
  }

  return {
    Host,
    view: (name: string, options: Options) => <Outlet name={name} options={options} />,
    prepare(name: string) {
      if (!parking || entries.size >= limit || [...entries].some(entry => entry.key === name)) return
      const entry = build(name)
      parking.append(entry.host)
      entries.add(entry)
      publish()
      entry.value.prepare?.()
    },
    clear() {
      for (const entry of entries) drop(entry)
      views.set([])
    },
  }
}
