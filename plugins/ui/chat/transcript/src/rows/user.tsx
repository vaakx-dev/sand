import { contextLinks, promptLabel, type ContextLink, type ContextRecord, type FileBlock, type UserPart } from '@sand/chats/contract'
import { contextFormats, copyContext } from '@sand/context/contract'
import type { UserItem } from '../contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { bytes, isArchiveName, quoteBlocks, quotedText } from '@sand/util'
import { selectingIn, type IconName, type Kit, type MenuSpec, type ContextMenu } from '@sand/ui-kit/contract'
import { slot, menuTarget, Watch } from '@sand/web-client/web/contract'
import type { Sig } from '@sand/reactive'
import type { HybridContent as Child } from '@sand/ui'
import { actionRow, pressable, row, tapReveal, type RowContext, type RowMaker } from './row'

const chip = ({ icon }: Kit, name: string, iconName: IconName, size?: number) => (
  <span className="ui-control inline-flex h-8 min-w-0 max-w-full items-center gap-2 bg-neutral-800 px-3 text-xs text-neutral-100" title={name}>
    <span className="inline-flex shrink-0 text-neutral-400">{slot(icon(iconName, 'sm'))}</span>
    <span className="min-w-0 truncate">{slot(name)}</span>
    {slot(size !== undefined && <span className="ui-metric shrink-0 text-neutral-500">{slot(bytes(size))}</span>)}
  </span>
)

const VIDEO_EXTENSION = /\.(?:mp4|m4v|webm|mov|mkv|3gp)$/i

const isVideoBlock = (block: FileBlock) => Boolean(block.mediaId) && (Boolean(block.mediaType?.startsWith('video/')) || VIDEO_EXTENSION.test(block.name))

const fileChip = (kit: Kit, block: FileBlock) => chip(kit, block.name, isArchiveName(block.name) ? 'file-archive' : 'file', block.size)

const videoCard = (block: FileBlock, context: RowContext) => (
  <div data-part="video-card" className="flex min-w-48 max-w-full flex-col overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 sm:max-w-sm">
    {slot(
      context.video(block, context.conversation, {
        class: 'block max-h-80 w-full bg-neutral-950 object-contain',
        title: block.name,
      }),
    )}
    <div className="flex min-w-0 items-center gap-2 border-t border-neutral-800 px-3 py-1.5 text-xs text-neutral-100">
      <span className="inline-flex shrink-0 text-neutral-400">{slot(context.kit.icon('video', 'sm'))}</span>
      <span className="min-w-0 flex-1 truncate">{slot(block.name)}</span>
      <span className="ui-metric shrink-0 text-neutral-500">{slot(bytes(block.size))}</span>
    </div>
  </div>
)

const attachment = (part: UserPart, context: RowContext) => {
  if (part.kind === 'image')
    return context.media(part.block, context.conversation, {
      class: 'ui-control block max-h-32 max-w-48 bg-neutral-800',
      title: part.block.name ?? '',
      maxHeight: 128,
    })
  if (part.kind === 'document') return chip(context.kit, part.block.name ?? 'document', 'file', part.block.size)
  if (part.kind === 'file') return isVideoBlock(part.block) ? videoCard(part.block, context) : fileChip(context.kit, part.block)
  if (part.kind === 'skill') return chip(context.kit, part.name, 'sparkles')
  return null
}

const quoted = (text: string, context: RowContext) => {
  const { quoteButton } = context.kit
  return quoteButton(
    {
      class: 'mt-3 w-full first:mt-0',
      title: 'Show where this came from',
      'data-markdown': quotedText([{ kind: 'quote', text }]),
      onClick: event => {
        if (event.currentTarget instanceof Element) context.jump(event.currentTarget, text)
      },
    },
    text,
  )
}

const withChips = (text: string, records: ContextRecord[], context: RowContext) => {
  const links = contextLinks(text)
  const recordOf = (link: ContextLink) => records.find(record => record.id === link.id && record.kind === link.kind)
  const linked = links.flatMap((link, index) => [text.slice(links[index - 1]?.end ?? 0, link.start), context.chip(link, recordOf(link))])
  return [...linked, text.slice(links.at(-1)?.end ?? 0)]
}

const blocks = (text: string, records: ContextRecord[], context: RowContext) =>
  quoteBlocks(text)
    .filter(block => block.text)
    .map(block => (block.kind === 'quote' ? quoted(block.text, context) : <div className="mt-3 first:mt-0">{slot(withChips(block.text, records, context))}</div>))

const markdownOf = (node: Node): string => {
  if (node instanceof HTMLElement && node.dataset.markdown) return node.dataset.markdown
  if (node instanceof Text) return node.data
  return [...node.childNodes].map(markdownOf).join('')
}

const selectedMarkdown = (range: Range) => {
  const pieces = [...range.cloneContents().childNodes]
  const separator = pieces.some(piece => piece instanceof HTMLDivElement) ? '\n\n' : ''
  return pieces.map(markdownOf).join(separator)
}

const copySelection = (records: ContextRecord[]) => (event: React.ClipboardEvent) => {
  const selection = document.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed || !event.clipboardData) return
  if (copyContext(event.clipboardData, selectedMarkdown(selection.getRangeAt(0)), records)) event.preventDefault()
}

type Sender = { record: ContextRecord } | { label: string }

const ORIGIN_LABELS: Record<string, string> = {
  agent: 'Agent',
  bot: 'Bot',
  job: 'Job',
  routine: 'Routine',
  wake: 'Watch',
}

const senderRecordOf = (records: ContextRecord[]) => records.find(record => record.data.sent === true)

const senderOf = (records: ContextRecord[], origin?: string): Sender | undefined => {
  const record = senderRecordOf(records)
  if (record) return { record }
  if (origin && origin !== 'user') return { label: ORIGIN_LABELS[origin] ?? origin }
  return undefined
}

const withoutSender = (text: string, sender: ContextRecord) => {
  const link = contextLinks(text).find(found => found.id === sender.id && found.kind === sender.kind)
  return link ? (text.slice(0, link.start) + text.slice(link.end)).trim() : text
}

const bubble = (text: string, records: ContextRecord[], props: ReturnType<ContextMenu['target']>, context: RowContext) => (
  <div
    ref={menuTarget(props)}
    data-part="user-message"
    className="min-w-0 rounded-lg bg-neutral-800 px-3 py-2 text-sm text-neutral-100 whitespace-pre-wrap wrap-anywhere"
    data-quote=""
    onCopy={copySelection(records)}
  >
    {slot(blocks(text, records, context))}
  </div>
)

interface Relayed {
  sender: Sender
  text: string
  records: ContextRecord[]
  attachments: Child[]
  open: Sig<boolean>
}

const senderLine = ({ plainButton }: Kit, sender: Sender, context: RowContext) => (
  <div className="flex min-w-0 max-w-full items-baseline gap-1.5 text-xs text-neutral-400">
    <span className="shrink-0">From</span>
    {slot(
      'record' in sender ? (
        plainButton(
          {
            class: 'min-w-0 truncate font-medium text-neutral-100 hover:underline',
            title: sender.record.label,
            onClick: () => context.open(sender.record),
          },
          sender.record.label,
        )
      ) : (
        <span className="min-w-0 truncate font-medium text-neutral-100">{slot(sender.label)}</span>
      ),
    )}
  </div>
)

const relayedBody = ({ text, records, attachments, open }: Relayed, context: RowContext) => (
  <Watch source={open}>
    {opened =>
      opened ? (
        <div className="mt-1 flex min-w-0 flex-col gap-2 text-neutral-100 wrap-anywhere" data-quote="" onCopy={copySelection(records)}>
          {slot(attachments.length > 0 && <div className="flex flex-wrap gap-2">{slot(attachments)}</div>)}
          {slot(text && <div className="min-w-0 leading-relaxed wrap-anywhere">{slot(context.markdown.nodes(text, context.prose))}</div>)}
        </div>
      ) : (
        <div className="mt-px truncate text-neutral-400">{slot(promptLabel(text))}</div>
      )
    }
  </Watch>
)

const relayedQuote = (relayed: Relayed, spec: () => MenuSpec, context: RowContext) => {
  const flip = () => relayed.open.set(!relayed.open.get())
  const fold = (event: MouseEvent) => {
    if (!selectingIn(event.currentTarget) && !pressable(event.target)) flip()
  }
  const foldByKey = (event: React.KeyboardEvent) => {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    flip()
  }
  return (
    <Watch source={() => relayed.open.get()}>
      {expandedNow => (
        <div
          ref={menuTarget(context.menu.target(spec, fold, 'text'))}
          className="flex min-w-0 max-w-full cursor-pointer gap-3 py-1 text-sm"
          role="button"
          tabIndex={0}
          aria-expanded={expandedNow}
          onKeyDown={foldByKey}
        >
          <span className="w-1 shrink-0 rounded-full bg-neutral-700 group-hover:bg-neutral-600" />
          <div className="flex min-w-0 flex-col">
            {slot(senderLine(context.kit, relayed.sender, context))}
            {slot(relayedBody(relayed, context))}
          </div>
        </div>
      )}
    </Watch>
  )
}

export const userMessage = (item: UserItem, context: RowContext, actions: (text: string) => MenuAction[], note?: () => Child) =>
  row(`user:${item.key}`, item, () => {
    const { copyButton } = context.kit
    const text = item.parts.flatMap(part => (part.kind === 'text' ? [part.text] : [])).join('\n\n')
    const records = item.parts.flatMap(part => (part.kind === 'context' ? part.records : []))
    const attachments = item.parts.map(part => attachment(part, context)).filter(Boolean)
    const sender = senderOf(records, item.origin)
    const shown = sender && 'record' in sender ? withoutSender(text, sender.record) : text
    const spec = () => ({ title: 'Message', subtitle: promptLabel(shown).slice(0, 80), actions: actions(shown) })
    const reveal = tapReveal()
    const relayed = sender && { sender, text: shown, records, attachments, ...context.states.get(`user:${item.key}`) }
    return (
      <div
        className={['chat-row group mt-2 mb-2 flex flex-col gap-2', relayed ? 'items-start pr-16 md:pr-32' : 'items-end pl-16 md:pl-32'].filter(Boolean).join(' ')}
        data-item={item.key}
      >
        {slot(!relayed && attachments.length > 0 && <div className="flex flex-wrap justify-end gap-2">{slot(attachments)}</div>)}
        {slot(
          relayed
            ? relayedQuote(relayed, spec, context)
            : shown && <div className="min-w-0 max-w-full">{slot(bubble(shown, records, context.menu.target(spec, reveal.onClick, 'text'), context))}</div>,
        )}
        {slot(
          actionRow(
            { shownOnTouch: () => (relayed ? relayed.open.get() : reveal.tapped.get()), space: 'kept', class: '-mt-1' },
            shown && copyButton({ text: () => shown, formats: () => contextFormats(shown, records), size: 'sm' }),
            context.menu.button(spec, { size: 'sm' }),
          ),
        )}
        {slot(note?.())}
        {slot(!item.steer && context.branchSwitch?.(item.key))}
      </div>
    )
  })

const userActions = (item: UserItem, context: RowContext) => (text: string) => {
  const replies = context.reply?.(text) ?? []
  if (item.steer || !context.rewrite) return replies
  return [...replies, ...context.rewrite(item.key, text)]
}

export const userRow: RowMaker<'user'> = (item, context) => userMessage(item, context, userActions(item, context))
