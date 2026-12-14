import { type DomContent as Child, slot, reactView, Watch, Rows } from '@sand/web-client/web/contract'
import type { Markdown } from '@sand/markdown/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { clip } from '@sand/util'
import { derive, type Sig } from '@sand/reactive'
import type { PullTalk, Remark, ReviewThread, Said } from '../contract'
import type { Item } from './rows'

export type Loaded = { talk: PullTalk } | { error: string }

export interface TalkParts {
  kit: Kit
  markdown: Markdown
  items(): Item[]
  talk(item: Item): Loaded | undefined
  follow(item: Item): Promise<unknown>
  unfollow(item: Item): Promise<unknown>
  quote(text: string): void
}

const QUOTE_MOST = 1_000

const placeOf = ({ path, line }: ReviewThread) => (line ? `${path}:${line}` : path)

const threadQuote = (talk: PullTalk, thread: ReviewThread) =>
  [`PR #${talk.number} review on ${placeOf(thread)}`, ...thread.remarks.map(remark => `${remark.author}: ${remark.body}`)].join('\n')

const saidQuote = (talk: PullTalk, said: Said) => `PR #${talk.number}, ${said.author} ${said.verdict ?? 'commented'}:\n${said.body}`

const addButton = (parts: TalkParts, text: string) =>
  parts.kit.secondaryAction(
    { size: 'sm', title: 'Add to the chat as a quote', onClick: () => parts.quote(clip(text, QUOTE_MOST)) },
    parts.kit.icon('reply', 'xs'),
    'Add to chat',
  )

const card = (parts: TalkParts, head: Child[], body: Child, quote: string) =>
  reactView(
    <div className="flex min-w-0 flex-col gap-2 border-l border-neutral-700 pl-3">
      <div className="flex min-w-0 items-center gap-2 text-xs text-neutral-400">
        {slot(head)}
        <span className="flex-1" />
        {slot(addButton(parts, quote))}
      </div>
      {slot(body)}
    </div>,
  )

const written = (parts: TalkParts, remark: Remark) =>
  reactView(<div className="min-w-0 text-sm wrap-anywhere">{slot(parts.markdown.nodes(remark.body, { size: 'compact' }))}</div>)

const author = (name: string) => reactView(<span className="shrink-0 font-medium text-neutral-100">{name}</span>)

const threadView = (parts: TalkParts, talk: PullTalk, thread: ReviewThread) =>
  card(
    parts,
    [parts.kit.monoMeta(placeOf(thread)), thread.outdated ? reactView(<span className="shrink-0">outdated</span>) : null],
    reactView(
      <div className="flex min-w-0 flex-col gap-3">
        {slot(
          thread.remarks.map(remark =>
            reactView(
              <div className="flex min-w-0 flex-col gap-1">
                <div className="text-xs">{slot(author(remark.author))}</div>
                {slot(written(parts, remark))}
              </div>,
            ),
          ),
        )}
      </div>,
    ),
    threadQuote(talk, thread),
  )

const saidView = (parts: TalkParts, talk: PullTalk, said: Said) =>
  card(
    parts,
    [
      author(said.author),
      reactView(<span className={said.verdict === 'requested changes' ? parts.kit.toneText.danger : ''}>{slot(said.verdict ?? 'commented')}</span>),
    ],
    said.body ? written(parts, said) : null,
    saidQuote(talk, said),
  )

const listed = (parts: TalkParts, title: string, views: HTMLElement[], empty: string) =>
  parts.kit.pageSection({ title }, views.length ? reactView(<div className="flex min-w-0 flex-col gap-2">{slot(views)}</div>) : parts.kit.metaLine(empty))

const talkView = (parts: TalkParts, talk: PullTalk) =>
  reactView(
    <div className="flex min-w-0 flex-col gap-5">
      {slot(
        listed(
          parts,
          'Review comments',
          talk.threads.map(thread => threadView(parts, talk, thread)),
          'No review comments.',
        ),
      )}
      {slot(
        listed(
          parts,
          'Conversation',
          talk.conversation.map(said => saidView(parts, talk, said)),
          'No comments.',
        ),
      )}
    </div>,
  )

const loadedView = (parts: TalkParts, loaded: Loaded | undefined) => {
  if (!loaded) return parts.kit.loadingState()
  if ('error' in loaded) return parts.kit.errorText(loaded.error)
  return talkView(parts, loaded.talk)
}

const followRow = (parts: TalkParts, item: Sig<Item>) =>
  parts.kit.settingsRow(
    { title: 'Keep up with it', detail: 'Wakes this thread when CI finishes, a review or comment lands, or it conflicts, and archives it once it merges' },
    parts.kit.toggleSwitch({
      on: () => item.get().following,
      'aria-label': 'Follow this pull request',
      onClick: () => (item.get().following ? parts.unfollow(item.get()) : parts.follow(item.get())),
    }),
  )

const pullView = (parts: TalkParts, item: Sig<Item>) =>
  reactView(
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0">{slot(parts.kit.monoMeta(() => `#${item.get().number}`))}</span>
        {slot(parts.kit.rowTitle(() => item.get().title))}
        <span className="flex-1" />
        {slot(
          parts.kit.iconButton(
            { title: 'Open on GitHub', 'aria-label': 'Open on GitHub', onClick: () => parts.kit.openTab(item.get().url) },
            parts.kit.icon('external', 'sm'),
          ),
        )}
      </div>
      {slot(followRow(parts, item))}
      <Watch source={() => parts.talk(item.get())}>{loaded => loadedView(parts, loaded)}</Watch>
    </div>,
  )

export const talkPanel = (parts: TalkParts) =>
  reactView(
    <div className="flex min-w-0 flex-col gap-8 p-4">
      <Rows<Item> items={derive(parts.items)} identify={item => item.url}>
        {item => pullView(parts, item)}
      </Rows>
    </div>,
  )
