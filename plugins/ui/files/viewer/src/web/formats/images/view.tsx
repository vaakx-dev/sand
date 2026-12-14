import { Button, useSandTheme } from '@sand/ui'
import { useEffect, useRef, useState } from 'react'
import type { FileViewer, OpenFile, PictureLook } from '../../../contract'
import { decoded } from './decode'
import type { Decoded } from './decoder/answer'

type Zoom = 'fit' | 'actual'

const sizeLabel = ({ width, height, pages }: Decoded) => {
  const size = `${width.toLocaleString('en')} × ${height.toLocaleString('en')}`
  return pages > 1 ? `${size} · page 1 of ${pages}` : size
}

function PictureCanvas({ name, image, look }: { name: string; image: Decoded; look: PictureLook }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const transferredRef = useRef(false)

  useEffect(() => {
    const node = canvasRef.current
    if (!node || transferredRef.current) return
    transferredRef.current = true
    node.getContext('bitmaprenderer')?.transferFromImageBitmap(image.image)
  }, [image])

  return (
    <canvas
      ref={canvasRef}
      width={image.width}
      height={image.height}
      role="img"
      aria-label={name}
      style={look.style}
      onClick={look.onClick}
    />
  )
}

function TiffPictureView({ viewer, name, image }: { viewer: FileViewer; name: string; image: Decoded }) {
  const { tokens } = useSandTheme()
  const [zoom, setZoom] = useState<Zoom>('fit')
  const actual = zoom === 'actual'

  return (
    <div style={{ display: 'flex', flex: 1, flexDirection: 'column' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '12px 12px 0' }}>
        <span style={{ fontSize: 12, color: tokens.colorMuted, fontVariantNumeric: 'tabular-nums' }}>{sizeLabel(image)}</span>
        <div role="radiogroup" aria-label="Zoom" style={{ display: 'inline-flex', gap: 2, padding: 2, borderRadius: 6, backgroundColor: tokens.backgroundElevated }}>
          <Button size="sm" variant={!actual ? 'primary' : 'ghost'} onClick={() => setZoom('fit')}>
            Fit
          </Button>
          <Button size="sm" variant={actual ? 'primary' : 'ghost'} onClick={() => setZoom('actual')}>
            Actual size
          </Button>
        </div>
      </div>
      {viewer.picture({
        actual: () => actual,
        toggle: () => setZoom(prev => (prev === 'actual' ? 'fit' : 'actual')),
        element: look => <PictureCanvas name={name} image={image} look={look} />,
      })}
    </div>
  )
}

const renderTiff = async (viewer: FileViewer, file: OpenFile) => {
  const image = await decoded(file)
  return <TiffPictureView viewer={viewer} name={file.name} image={image} />
}

export { renderTiff }
