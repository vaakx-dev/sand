import { filePickers } from './integrations/file-pickers'
import { bytes } from '@sand/util'
import { effect, useComputed, type Derive } from '@sand/reactive'
import { mediaView } from '@sand/media/web/contract'
import { helloAttachments } from '../contract'
import type { ShelfContext } from './context'
import type { HeldItems, Held, Shelf, ShelfPlace } from './contract'
import { drops } from './drop'
import type { Uploads } from './uploads'
import type { Tray } from './view'
import { useLayoutEffect } from 'react'

const fallbackUploadBytes = 1024 ** 3

const pasteLimit = 32 * 1024

const pastedFile = (text: string) => new File([text], 'Pasted text.txt', { type: 'text/plain' })

export const uploadLimit = (ctx: ShelfContext) => ctx.wire.hello(helloAttachments)?.uploadBytes ?? fallbackUploadBytes

export const createShelf = (ctx: ShelfContext, attachable: Derive<boolean>, uploads: Uploads, items: HeldItems, place: ShelfPlace, view: () => typeof import('./view') | undefined): Shelf => {
  const tooLarge = (item: Held) => item instanceof File && item.size > uploadLimit(ctx)
  const add = (files: Iterable<File>) => items.update(list => [...list, ...files])
  const files = () => items.get().filter((item): item is File => item instanceof File && !tooLarge(item))

  const uploadFiles = () => {
    const device = place.device()
    if (attachable.get()) for (const file of files()) uploads.start(file, device)
  }

  const tray: Tray = {
    items,
    thread: place.thread,
    tooLarge: item => (tooLarge(item) ? `Larger than ${bytes(uploadLimit(ctx))}` : undefined),
    upload: file => uploads.state(file, place.device()),
    retry: file => uploads.retry(file, place.device()),
    remove(item) {
      if (item instanceof File) uploads.cancel(item)
      items.update(list => list.filter(other => other !== item))
    },
  }

  const pickers = filePickers(add)
  const parts = { kit: ctx.kit, media: ctx.get(mediaView), tray }
  function ShelfView() {
    useLayoutEffect(() => effect(uploadFiles), [])
    const held = useComputed(() => items.get())
    const loaded = useComputed(() => items.get().length ? view() : undefined)
    return (
      <>
        {pickers.view}
        {loaded && <loaded.Attachments parts={parts} held={held} />}
      </>
    )
  }
  return {
    attachable: () => attachable.get(),
    rejected: () => items.get().some(tooLarge),
    pick: pickers.pick,
    paste(text) {
      if (text.length <= pasteLimit || !attachable.get()) return false
      add([pastedFile(text)])
      return true
    },
    view: () => <ShelfView />,
    drops: area => drops(ctx.kit, { attachable: () => attachable.get(), add }, area),
  }
}
