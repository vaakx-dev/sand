import { lazyValues } from '@sand/reactive'
import { div, dynamicChild, path, rect, svg } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

type Encode = typeof import('uqr').encode

export type QrSize = 'md' | 'lg'

const widths: Record<QrSize, string> = { md: 'w-32', lg: 'w-40' }

const loadEncode = () => import('uqr').then(module => module.encode)

const drawing = (encode: Encode, text: string) => {
  const { data, size: cells } = encode(text, { border: 2 })
  const marks = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join('')
  return svg({ viewBox: `0 0 ${cells} ${cells}`, width: '100%' }, rect({ width: cells, height: cells, fill: '#fff' }), path({ d: marks, fill: '#000' }))
}

export const qrCodes = (ctx: Context) => {
  const encoders = lazyValues<Encode>(ctx)
  return (text: string, size: QrSize = 'lg') => {
    encoders.prefetch(loadEncode)
    return div(
      { class: [widths[size], 'aspect-square max-w-full shrink-0 overflow-hidden rounded-lg bg-white'], role: 'img', 'aria-label': 'QR code' },
      dynamicChild(
        () => encoders.value(loadEncode),
        encode => (encode ? drawing(encode, text) : null),
      ),
    )
  }
}
