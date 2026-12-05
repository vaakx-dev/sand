import { expect, test } from 'bun:test'
import { appReplyOf } from '@sand/devices-contract'

test('an Android app reply is kept only when its kind and fields are whole', () => {
  const share = { kind: 'share' as const, text: 'Holiday photos', files: [{ url: '/shared/1', name: 'beach.jpg', type: 'image/jpeg' }] }
  expect(appReplyOf({ kind: 'network', extra: true })).toEqual({ kind: 'network' })
  expect(appReplyOf({ kind: 'install-failed', reason: 'No space left' })).toEqual({ kind: 'install-failed', reason: 'No space left' })
  expect(appReplyOf(share)).toEqual(share)
  expect(appReplyOf({ kind: 'install-failed' })).toBeUndefined()
  expect(appReplyOf({ kind: 'install-progress', fraction: 1.5 })).toBeUndefined()
  expect(appReplyOf({ ...share, files: [{ url: 'https://example.com/beach.jpg', name: 'beach.jpg', type: 'image/jpeg' }] })).toBeUndefined()
  expect(appReplyOf({ kind: 'reboot' })).toBeUndefined()
})
