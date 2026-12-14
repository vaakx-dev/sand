import { onTimeout } from '@sand/reactive'
import { errorMessage } from '@sand/util'
import { Button, Input, ListRow } from '@sand/ui'
import { useEffect, useState } from 'react'
import type { External, Login, Pointer, SourceItem } from '../../../contract'
import type { LoginsModel } from '../model'
import { EditForm, Field } from '../parts'
import { managers } from './catalog'

const typingMs = 250

const shownItems = 50

const kindNames = { website: 'Login', key: 'Key' } as const

const pointerOf = (item: SourceItem): Pointer =>
  item.source === '1password'
    ? { source: item.source, item: item.item, vault: item.vault, ...(item.account && { account: item.account }) }
    : { source: item.source, item: item.item }

const metaOf = ({ kind, sites, place, totp }: SourceItem) => [kindNames[kind], sites.join(', '), place, totp ? 'authenticator' : ''].filter(Boolean).join(' · ')

interface PickProps {
  model: LoginsModel
  source: External
  finish(login: Login): void
  close(): void
}
export function PickRows({ model, source, finish, close }: PickProps) {
  const { name } = managers[source]
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<SourceItem[]>()
  const [item, choose] = useState<SourceItem>()
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    const cancel = onTimeout(
      () => {
        void model.search(source, query).then(
          found => {
            if (active) {
              setFailure('')
              setItems(found)
            }
          },
          error => {
            if (active) setFailure(errorMessage(error))
          },
        )
      },
      query.trim() ? typingMs : 0,
    )
    return () => {
      active = false
      cancel()
    }
  }, [source, model, query, retry])
  if (item)
    return (
      <EditForm
        save="Add login"
        cancel={() => choose(undefined)}
        ready={v => item.kind !== 'website' || !!(item.sites.length || v.site?.trim())}
        submit={async v => {
          const name = v.name?.trim(),
            site = v.site?.trim()
          finish(await model.pick({ ...pointerOf(item), ...(name && { name }), ...(site && { site }) }))
        }}
      >
        <div>
          {item.name}
          <p className="text-xs text-neutral-400">{metaOf(item)}</p>
        </div>
        <Field name="name" label="Name" placeholder={item.name} autoFocus />
        {item.kind === 'website' && <Field name="site" label="Site" inputMode="url" placeholder={item.sites[0] ?? 'github.com'} />}
      </EditForm>
    )
  return (
    <>
      <div className="flex items-center gap-2 px-3 pb-2">
        <Input type="search" autoFocus aria-label={`Search ${name}`} placeholder={`Search ${name}`} value={query} onChange={e => setQuery(e.target.value)} />
        <Button size="sm" onClick={close}>
          Cancel
        </Button>
      </div>
      {failure ? (
        <p role="alert">
          {failure}
          <Button onClick={() => setRetry(n => n + 1)}>Retry</Button>
        </p>
      ) : !items ? (
        <p>Searching {name}…</p>
      ) : !items.length ? (
        <p>{query.trim() ? 'Nothing matches.' : `Nothing in ${name} sand can use.`}</p>
      ) : (
        <>
          {items.slice(0, shownItems).map(found => (
            <ListRow key={found.item} title={found.name} subtitle={metaOf(found)} onClick={() => choose(found)} />
          ))}
          {items.length > shownItems && <p>Showing the first {shownItems}. Type to narrow it down.</p>}
        </>
      )}
    </>
  )
}
