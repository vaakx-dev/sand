import { testPage } from '@sand/reactive/test'
import { expect, test } from 'bun:test'
import { calm } from '../src/web/scenes/draw'

test('calm reuses its pixels until the geometry, color or strength changes', async () => {
  await using page = testPage()
  const layers: Uint8ClampedArray[] = []
  class Canvas {
    pixels?: Uint8ClampedArray
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      return {
        createImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) }),
        putImageData: (image: ImageData) => { this.pixels = image.data },
        save() {},
        restore() {},
        drawImage: (layer: Canvas) => layers.push(layer.pixels!),
      }
    }
  }
  page.install({ OffscreenCanvas: Canvas })
  const pen = new OffscreenCanvas(400, 800).getContext('2d')!
  calm(pen, 400, 800, '#112233', 1)
  calm(pen, 400, 800, '#112233', 1)
  calm(pen, 401, 800, '#112233', 1)
  calm(pen, 401, 801, '#112233', 1)
  calm(pen, 401, 801, '#aabbcc', 1)
  calm(pen, 401, 801, '#aabbcc', 0)
  expect(layers[1]).toBe(layers[0])
  expect(new Set(layers).size).toBe(5)
  expect([...layers[4]!.slice(0, 3)]).toEqual([170, 187, 204])
  expect(layers[5]!.every((value, i) => i % 4 !== 3 || value === 0)).toBe(true)
})
