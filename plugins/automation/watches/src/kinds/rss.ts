import { clip, oneLine } from '@sand/util'
import { z } from 'zod'
import { type Change, checkPattern, type Kind, type KindContext } from '../contract'
import { fetchText, poll } from './poll'

const seenMost = 1_000
const detailMost = 2_000

const input = z.object({
  url: z.url().describe('The RSS or Atom feed'),
  match: z.string().superRefine(checkPattern).optional().describe('Only items whose title matches this regular expression, ignoring case'),
  every_minutes: z.number().int().min(5).default(30).describe('How often to check, in minutes'),
})

const seen = z.array(z.string())

interface Item {
  id: string
  title: string
  link?: string
  text?: string
  at?: number
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

const decode = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return entities[name.toLowerCase()] ?? whole
    const code = name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

const textOf = (raw: string) =>
  raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map(part => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decode(part)))
    .join('')
    .trim()

const plain = (html: string) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

const blocks = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(match => match[1]!)

const field = (block: string, ...tags: string[]) => {
  for (const tag of tags) {
    const [inner] = blocks(block, tag)
    const text = inner === undefined ? '' : textOf(inner)
    if (text) return text
  }
}

const attributes = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)].map(match => [match[1]!.toLowerCase(), decode(match[3] ?? match[4] ?? '')]))

const atomLink = (block: string) =>
  [...block.matchAll(/<link\b([^>]*)>/gi)]
    .map(match => attributes(match[1]!))
    .find(attrs => attrs.href && (!attrs.rel || attrs.rel === 'alternate'))?.href

const itemOf = (block: string): Item | undefined => {
  const title = field(block, 'title') ?? ''
  const link = atomLink(block) ?? field(block, 'link')
  const id = field(block, 'guid', 'id') ?? link ?? title
  if (!id) return
  const body = field(block, 'description', 'summary', 'content')
  const date = Date.parse(field(block, 'pubDate', 'published', 'updated') ?? '')
  return { id, title: plain(title) || 'Untitled', ...(link && { link }), ...(body && { text: plain(body) }), ...(Number.isFinite(date) && { at: date }) }
}

const readFeed = (xml: string) => {
  const items = [...blocks(xml, 'item'), ...blocks(xml, 'entry')].flatMap(block => itemOf(block) ?? [])
  if (!items.length && !/<(rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error("This doesn't look like an RSS or Atom feed")
  const head = xml.replace(/<(item|entry)\b[\s\S]*?<\/\1>/gi, '')
  return { title: field(head, 'title'), items }
}

const changeOf = (item: Item, from: string): Change => {
  const detail = [item.link, item.text && clip(item.text, detailMost)].filter(Boolean).join('\n\n')
  return { at: item.at ?? Date.now(), from, key: item.id, summary: oneLine(item.title, 200), ...(detail && { detail }) }
}

const check = async (url: string, match: RegExp | undefined, context: KindContext) => {
  const feed = readFeed(await fetchText(url, context.signal, { accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5' }))
  const saved = seen.safeParse(context.state)
  const known = new Set(saved.success ? saved.data : [])
  const ids = feed.items.map(item => item.id)
  context.save([...new Set([...ids, ...known])].slice(0, seenMost))
  if (!saved.success) return
  const from = feed.title ? oneLine(feed.title, 80) : new URL(url).host
  const fresh = feed.items.filter(item => !known.has(item.id) && (!match || match.test(item.title)))
  for (const item of fresh.reverse()) context.emit(changeOf(item, from))
}

export const rss: Kind<typeof input> = {
  name: 'rss',
  label: 'Feed',
  description: 'Reports new items in an RSS or Atom feed, optionally only those whose title matches',
  input,
  describe: ({ url, match }) => `${url}${match ? ` matching /${match}/` : ''}`,
  start({ url, match, every_minutes }, context) {
    const pattern = match === undefined ? undefined : new RegExp(match, 'i')
    poll(every_minutes, context, () => check(url, pattern, context))
  },
}
