import { lazyValues } from '@sand/reactive'
import { useComputed } from '@sand/reactive'
import type { Context } from 'drydock'

type Encode = typeof import('uqr').encode

export type QrSize = 'md' | 'lg'

const widths: Record<QrSize, string> = { md: 'w-32', lg: 'w-40' }

const loadEncode = () => import('uqr').then(module => module.encode)

const drawing = (encode: Encode, text: string) => {
  const { data, size: cells } = encode(text, { border: 2 })
  const marks = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join('')
  return (
    <svg viewBox={`0 0 ${cells} ${cells}`} width="100%">
      <rect width={cells} height={cells} fill="#fff" />
      <path d={marks} fill="#000" />
    </svg>
  )
}
export const qrCodes = (ctx: Context) => {
  const encoders = lazyValues<Encode>(ctx)
  function QR({ text, size }: { text: string; size: QrSize }) {
    const encode = useComputed(() => encoders.value(loadEncode))
    return (
      <div className={`${widths[size]} aspect-square max-w-full shrink-0 overflow-hidden rounded-lg bg-white`} role="img" aria-label="QR code">
        {encode && drawing(encode, text)}
      </div>
    )
  }
  return (text: string, size: QrSize = 'lg') => {
    encoders.prefetch(loadEncode)
    return <QR text={text} size={size} />
  }
}
