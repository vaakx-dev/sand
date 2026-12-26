import { expect, test } from 'bun:test'
import type { Wire } from '@sand/devices-contract'
import type { Threads } from '@sand/web-client/contract'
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
