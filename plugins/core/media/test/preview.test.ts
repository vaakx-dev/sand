import { expect, test } from 'bun:test'
import type { Wire } from '@sand/devices-contract'
import type { Threads } from '@sand/web-client/contract'
import { testPage } from '@sand/reactive/test'
import { act, createElement } from 'react'
import { createImages } from '../src/web/image'
import { createSigner } from '../src/web/sign'

test('detaching a preview releases its URL without invalidating other views of the same file', async () => {
  const signer = createSigner({} as Wire, {} as Threads, async () => {})
  const file = { hash: 'local-clip', mediaType: 'video/webm' }
  signer.remember(file.hash, new Blob(['clip']))
  const first = signer.preview({ file })!
  const second = signer.preview({ file })!
  first.release()
  await expect(fetch(first.link.src)).rejects.toThrow()
  expect(await (await fetch(second.link.src)).text()).toBe('clip')
  second.release()
  await expect(fetch(second.link.src)).rejects.toThrow()
})

test('rerendering a video preserves its local preview and its signed fallback after a playback error', async () => {
  await using page = testPage()
  class Near {
    constructor(readonly notify: IntersectionObserverCallback) {}
    observe(target: Element) {
      queueMicrotask(() => this.notify([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver))
    }
    disconnect() {}
  }
  page.install({ IntersectionObserver: Near })
  const signer = createSigner({} as Wire, {} as Threads, async () => {})
  let signed = 0
  const kit = { loadingState: () => createElement('span'), errorState: () => createElement('span', null, 'unavailable') }
  const media = createImages(kit, {
    ...signer,
    sign: async () => ({ src: `https://media.test/clip/${++signed}`, expires: Infinity }),
  })
  const file = { hash: 'clip', mediaType: 'video/webm' }
  const blob = new Blob(['video'])
  media.remember(file.hash, blob)
  const render = (title: string) => page.render(media.video({ ...file }, undefined, { title }))
  const video = () => page.host.querySelector('video')!
  const url = () => video().getAttribute('src')!
  await render('Clip')
  const mounted = video()
  const preview = url()
  await render('Updated clip')
  expect(video()).toBe(mounted)
  expect(video().title).toBe('Updated clip')
  expect(url()).toBe(preview)
  expect(await (await fetch(preview)).text()).toBe('video')
  await act(async () => {
    video().dispatchEvent(new window.Event('error'))
  })
  await expect(fetch(preview)).rejects.toThrow()
  expect(url()).toBe('https://media.test/clip/1')
  await render('Renamed clip')
  expect(url()).toBe('https://media.test/clip/1')
  expect(signed).toBe(1)
})
