import type { Images } from '../image'
import type { ContextLink, ContextRecord } from '@sand/chats/contract'
import type { Markdown, NodeOptions } from '@sand/markdown/contract'
import type { FileOpener, Item, MediaImage, MediaVideo, RendererRegistry, Row, Surface } from '../contract'
import { selectingIn, type Kit } from '@sand/ui-kit/contract'
import { Watch } from '@sand/web-client/web/contract'
import { media, sig } from '@sand/reactive'
import type { ReactNode as Child } from 'react'

export interface RowContext extends Surface {
  kit: Kit
  registry: RendererRegistry
  markdown: Markdown
  download: Images['download']
  media: MediaImage
  video: MediaVideo
  prose: NodeOptions
  fileOpener: FileOpener
  chip(link: ContextLink, record?: ContextRecord): Child
  open(record: ContextRecord): void
}

export type RowMaker<K extends Item['kind']> = (item: Extract<Item, { kind: K }>, context: RowContext) => Row

type Space = 'kept' | 'freed'

interface ActionRowProps {
  shownOnTouch(): boolean
  space: Space
  class?: string
}

const HIDDEN_ON_TOUCH: Record<Space, string> = { kept: 'touch:pointer-events-none', freed: 'touch:hidden' }

export const row = <T,>(key: string, data: T, view: Row<T>['view']): Row<T> => ({ key, data, view })

export const pressable = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('a, button, input, textarea, video'))

export const tapReveal = () => {
  const tapped = sig(false)
  const touch = media('(hover: none)')
  const onClick = (event: MouseEvent) => {
    if (!touch.get() || selectingIn(event.currentTarget) || pressable(event.target)) return
    tapped.update(value => !value)
  }
  return { tapped, onClick }
}

export const actionRow = ({ shownOnTouch, space, class: extra }: ActionRowProps, ...children: Child[]) => (
  <Watch
    source={() =>
      [
        'flex h-6 shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible-within:opacity-100 touch:h-10 touch:gap-2',
        space === 'kept' && 'touch:mt-2',
        shownOnTouch() ? 'touch:opacity-100' : HIDDEN_ON_TOUCH[space],
        extra,
      ]
        .filter(Boolean)
        .join(' ')
    }
  >
    {look => <div className={look}>{children}</div>}
  </Watch>
)

export const workFrame = (...children: Child[]) => <div className="chat-row flex flex-col">{children}</div>
