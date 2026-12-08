import { type FileBlock } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { media } from '@sand/media/contract'
import { tools } from '@sand/tools/contract'
import { uploadBlob } from '@sand/transfers/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { attachmentsAdd, attachmentsUpload } from '../src/contract'
import { readVideo } from '../src/video'

let sand: Sand

beforeAll(async () => {
  sand = await startSand(
    [{ id: 'fake', models: ['m'], api: 'anthropic', replies: [[{ type: 'text', text: 'Got the video path.' }]] }],
    { plugins: ['core/transfers', 'agent/attachments', 'agent/file-tools'] },
  )
})

afterAll(() => sand.stop())

function makeTinyVideo(target: string): boolean {
  const ffmpeg = Bun.which('ffmpeg')
  if (!ffmpeg) return false
  const proc = Bun.spawnSync([
    ffmpeg,
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=3:size=320x240:rate=10',
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'libx264',
    '-y',
    target,
  ])
  return proc.exitCode === 0 && existsSync(target)
}

test('uploading a video links FileBlock.mediaId via Media.putFile and keeps model prompts strictly path-only', async () => {
  const payload = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00])
  const uploaded = await uploadBlob(sand.fetch, new Blob([payload], { type: 'video/mp4' }))
  const reply = await sand.ask(attachmentsUpload, { ...uploaded, name: 'phone-clip.mp4' })

  expect('added' in reply).toBe(true)
  if (!('added' in reply)) throw new Error('expected uploaded file')
  const block = reply.added as FileBlock
  expect(block.type).toBe('file')
  expect(block.name).toBe('phone-clip.mp4')
  expect(block.mediaType).toBe('video/mp4')
  expect(block.mediaId).toBeTruthy()
  expect(readFileSync(block.path)).toEqual(Buffer.from(payload))

  const store = sand.app.get(media)!
  const mediaFile = store.path({ hash: block.mediaId!, size: block.size, mediaType: 'video/mp4' })
  expect(existsSync(mediaFile)).toBe(true)
  expect(readFileSync(mediaFile)).toEqual(Buffer.from(payload))

  const movPath = join(sand.home, 'clip.mov')
  writeFileSync(movPath, payload)
  const addedMov = (await sand.ask(attachmentsAdd, { path: movPath })) as FileBlock
  expect(addedMov.type).toBe('file')
  expect(addedMov.mediaType).toBe('video/quicktime')
  expect(addedMov.mediaId).toBeTruthy()

  const chat = sand.chat('fake/m')
  const result = await sand.turns.run(chat, [block, { type: 'text', text: 'Check this clip' }])
  expect(result.text).toBe('Got the video path.')

  const [requestBody = ''] = sand.requests('fake')
  const parsed = JSON.parse(requestBody) as { messages: Array<{ role: string; content: Array<{ type: string; text?: string }> }> }
  const userContent = parsed.messages[0]?.content ?? []
  expect(userContent.map(item => item.type)).toEqual(['text', 'text'])
  expect(userContent[0]?.text).toContain('The user attached "phone-clip.mp4"')
  expect(userContent[0]?.text).toContain(block.path)
  expect(requestBody).not.toContain(Buffer.from(payload).toString('base64'))
})

test('readVideo degrades gracefully when ffmpeg is not installed', async () => {
  const clip = join(sand.home, 'no-ffmpeg.webm')
  writeFileSync(clip, new Uint8Array(256).fill(1))

  const store = sand.app.get(media)!
  const blocks = await readVideo(store, clip, { imageEdge: 2000, imageBytes: 3_750_000 }, { ffmpeg: null, ffprobe: null })
  expect(blocks).toHaveLength(1)
  expect(blocks[0]).toEqual({
    type: 'text',
    text: expect.stringContaining('ffmpeg is not installed'),
  })
  if (blocks[0]?.type === 'text') {
    expect(blocks[0].text).toContain('no-ffmpeg.webm')
    expect(blocks[0].text).toContain('video/webm')
    expect(blocks[0].text).toContain(clip)
  }
})

test('read tool returns video metadata and extracted keyframes on demand', async () => {
  const clip = join(sand.home, 'sample.mp4')
  if (!makeTinyVideo(clip)) return

  const chat = sand.chat('fake/m')
  const registry = sand.app.get(tools)!
  const result = await registry.run(
    { type: 'tool_call', id: 'read-video-1', name: 'read', input: { path: clip } },
    {
      cwd: sand.home,
      signal: new AbortController().signal,
      messaged: new AbortController().signal,
      conversation: chat,
      turn: 'turn-video',
      progress() {},
      wait: () => () => {},
    },
  )

  expect(result.isError).toBeUndefined()
  const [summary, ...images] = result.content
  expect(summary?.type).toBe('text')
  if (summary?.type === 'text') {
    expect(summary.text).toContain('Video: sample.mp4')
    expect(summary.text).toContain('320x240')
    expect(summary.text).toContain('h264')
    expect(summary.text).toContain('Extracted')
  }
  expect(images.length).toBeGreaterThanOrEqual(1)
  expect(images.length).toBeLessThanOrEqual(6)
  for (const frame of images) {
    expect(frame.type).toBe('image')
  }
})
