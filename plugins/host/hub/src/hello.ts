import type { RuntimeView } from '@sand/host-runtimes/contract'
import type { HelloKnown } from './client'
import { hashHelloTags, hashHelloValue, type Hello, type HelloTags, type HelloValues, helloActive } from './contract'
import type { HostGreetings } from './greetings'

export const mergeHello = (hello: Hello, others: RuntimeView[], host: HostGreetings, known?: HelloKnown): Hello => {
  const active = new Set(hello.fresh[helloActive.id] as string[] | undefined)
  for (const runtime of others) {
    if (runtime.state !== 'draining') continue
    for (const session of runtime.activity.sessions) active.add(session)
  }
  const fresh: HelloValues = { ...hello.fresh, ...host.fresh, [helloActive.id]: [...active] }
  const tags: HelloTags = { ...hello.tags }
  const shared: HelloValues = { ...hello.shared }

  for (const [id, value] of Object.entries(host.shared)) {
    const fieldTag = hashHelloValue(value)
    tags[id] = fieldTag
    if (!known?.tags || known.tags[id] !== fieldTag) shared[id] = value
  }

  const tag = Object.keys(tags).length > 0 ? hashHelloTags(tags) : hello.tag
  if (known?.tag && !known.tags && known.tag === tag) {
    return { tag, tags, fresh }
  }
  return Object.keys(shared).length > 0 ? { tag, tags, fresh, shared } : { tag, tags, fresh }
}
