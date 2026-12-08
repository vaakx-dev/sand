import { describe, expect, test } from 'bun:test'
import { formatVideoDuration, isVideoFile, isVideoName } from '../src/web/video'

describe('formatVideoDuration', () => {
  test('formats seconds, minutes, and hours', () => {
    expect(formatVideoDuration(0)).toBe('0:00')
    expect(formatVideoDuration(4.4)).toBe('0:04')
    expect(formatVideoDuration(4.6)).toBe('0:05')
    expect(formatVideoDuration(65)).toBe('1:05')
    expect(formatVideoDuration(3661)).toBe('1:01:01')
  })

  test('returns undefined for invalid durations', () => {
    expect(formatVideoDuration(-1)).toBeUndefined()
    expect(formatVideoDuration(Number.NaN)).toBeUndefined()
    expect(formatVideoDuration(Number.POSITIVE_INFINITY)).toBeUndefined()
  })
})

describe('isVideoFile', () => {
  test('matches video MIME types and common video extensions', () => {
    expect(isVideoFile(new File([''], 'clip.mp4', { type: 'video/mp4' }))).toBe(true)
    expect(isVideoFile(new File([''], 'clip.3gp', { type: 'video/3gpp' }))).toBe(true)
    expect(isVideoFile(new File([''], 'CLIP.MOV', { type: '' }))).toBe(true)
    expect(isVideoFile(new File([''], 'notes.txt', { type: 'text/plain' }))).toBe(false)
    expect(isVideoName('movie.webm')).toBe(true)
    expect(isVideoName('photo.png')).toBe(false)
  })
})
