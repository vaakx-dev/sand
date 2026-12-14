import { listen, registerInScope } from '@sand/reactive'
import type { PickSource } from '../contract'

export function filePickers(add: (files: Iterable<File>) => void) {
  const mounted = new Set<Record<PickSource, HTMLInputElement>>()
  const connect = (host: HTMLElement) => {
    const picker = (accept?: string, camera = false) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.hidden = true
      input.multiple = !camera
      if (accept) input.accept = accept
      if (camera) input.capture = 'environment'
      listen(input, 'change', () => {
        add(input.files ?? [])
        input.value = ''
      })
      host.append(input)
      return input
    }
    const group = { files: picker(), camera: picker('image/*', true), video: picker('video/*', true), library: picker('image/*,video/*') }
    mounted.add(group)
    registerInScope(() => mounted.delete(group))
  }
  return { connect, pick: (source: PickSource = 'files') => [...mounted].at(-1)?.[source].click() }
}
