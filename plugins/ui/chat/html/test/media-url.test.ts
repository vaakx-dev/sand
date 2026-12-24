import { expect, test } from 'bun:test'
import { rewriteWebMediaUrls } from '../src/page/media-url'

const HASH = 'a'.repeat(64)
const SIGNED = `/media/${HASH}.1798178400000.validSig_123/clip.mp4`

test('rewriteWebMediaUrls resolves peer URLs on media src attributes while ignoring scripts, styles, comments, and non-media prefixes', () => {
  const html = [
    `<video src="${SIGNED}#t=2" data-src="${SIGNED}" controls></video>`,
    `<audio src='${SIGNED}' controls></audio>`,
    `<video><source src=${SIGNED} type="video/mp4"></video>`,
    `<video src="http://[::1]${SIGNED}"></video>`,
    `<video src="/via/pc%20(1)${SIGNED}"></video>`,
    `<video src="//media/${HASH}.1798178400000.validSig_123/clip.mp4"></video>`,
    `<script>const x = '<video src="${SIGNED}"></video>'</script>`,
    `<style>.a { content: "<video src=\\"${SIGNED}\\">" }</style>`,
    `<!-- <video src="${SIGNED}"></video> -->`,
  ].join('\n')

  const calls: string[] = []
  const rewritten = rewriteWebMediaUrls(html, path => {
    calls.push(path)
    return `https://peer-pc.example${path}`
  })

  expect(calls).toEqual([SIGNED, SIGNED, SIGNED])
  expect(rewritten).toContain(`<video src="https://peer-pc.example${SIGNED}#t=2" data-src="${SIGNED}" controls></video>`)
  expect(rewritten).toContain(`<audio src='https://peer-pc.example${SIGNED}' controls></audio>`)
  expect(rewritten).toContain(`<source src=https://peer-pc.example${SIGNED} type="video/mp4">`)
  expect(rewritten).toContain(`<video src="http://[::1]${SIGNED}"></video>`)
  expect(rewritten).toContain(`<video src="/via/pc%20(1)${SIGNED}"></video>`)
  expect(rewritten).toContain(`<video src="//media/${HASH}.1798178400000.validSig_123/clip.mp4"></video>`)
  expect(rewritten).toContain(`<script>const x = '<video src="${SIGNED}"></video>'</script>`)
  expect(rewritten).toContain(`<!-- <video src="${SIGNED}"></video> -->`)
})

test('rewriteWebMediaUrls propagates wire.url failures instead of swallowing them', () => {
  expect(() =>
    rewriteWebMediaUrls(`<video src="${SIGNED}"></video>`, () => {
      throw new Error('peer disconnected')
    }),
  ).toThrow('peer disconnected')
})
