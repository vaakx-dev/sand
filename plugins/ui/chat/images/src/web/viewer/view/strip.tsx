import { useSignal } from '@sand/reactive'
import { DomNode } from '@sand/ui'
import { useLayoutEffect, useMemo, useRef } from 'react'
import type { Draw, Picture, Sender } from '../gallery'
import type { ViewerModel } from './model'
import { senderNames } from '../gallery'

interface Numbered {
  image: Picture
  index: number
}

interface Run {
  sender: Sender
  members: Numbered[]
}

const runsOf = (images: Picture[]) =>
  images.reduce<Run[]>((runs, image, index) => {
    const last = runs.at(-1)
    if (last?.sender === image.sender) last.members.push({ image, index })
    else runs.push({ sender: image.sender, members: [{ image, index }] })
    return runs
  }, [])

interface StripProps {
  model: ViewerModel
  draw: Draw
}

function Thumb({ model, draw, image, index }: StripProps & Numbered) {
  const active = useSignal(model.current) === index
  const button = useRef<HTMLButtonElement>(null)
  const picture = useMemo(() => draw(image, { class: 'block h-full', maxHeight: 48 }), [image, draw])
  useLayoutEffect(() => {
    if (active) button.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [active])
  return (
    <button type="button" ref={button} aria-label={image.name ?? `Image ${index + 1}`} aria-current={active} className={`h-12 shrink-0 cursor-pointer overflow-hidden rounded-md transition-opacity ${active ? '' : 'opacity-50 hover:opacity-80'}`} onClick={() => model.go(index)}>
      <DomNode node={picture} />
    </button>
  )
}

export function ViewerStrip({ model, draw }: StripProps) {
  return (
    <div className="shrink-0 overflow-x-auto px-5 pt-2 pb-4">
      <div className="mx-auto flex w-max gap-4">
        {runsOf(model.images).map(run => (
          <div key={run.members[0]!.index} className="flex shrink-0 flex-col gap-1">
            <div className="flex px-1"><span className="min-w-0 truncate text-xs text-neutral-500">{senderNames[run.sender]}</span></div>
            <div className="flex gap-2 p-1">
              {run.members.map(member => <Thumb key={member.index} {...member} model={model} draw={draw} />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
