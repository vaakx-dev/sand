import { useComputed } from '@sand/reactive'
import { createRef } from 'react'

const surfaceClass = 'block h-full w-full object-contain select-none'

export function imageStream(alt: string) {
  const image = createRef<HTMLImageElement>()
  let latest: string | undefined
  const setImageUrl = (url: string) => {
    latest = url
    if (image.current) {
      image.current.src = url
      image.current.hidden = false
    }
  }
  function ImageSurface() {
    return <img ref={image} alt={alt} draggable={false} className={surfaceClass} src={latest} hidden={!latest} />
  }
  return { surface: <ImageSurface />, setImageUrl, boxOf: () => image.current?.getBoundingClientRect() ?? new DOMRect() }
}

export function videoStream(alt: string, showImage: () => boolean) {
  const image = imageStream(alt)
  const ref = createRef<HTMLCanvasElement>()
  function VideoSurface() {
    return useComputed(showImage) ? image.surface : <canvas ref={ref} className={surfaceClass} />
  }
  const drawFrame = (frame: VideoFrame) => {
    try {
      const canvas = ref.current
      if (!canvas) return
      if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
        canvas.width = frame.displayWidth
        canvas.height = frame.displayHeight
      }
      canvas.getContext('2d')?.drawImage(frame, 0, 0, canvas.width, canvas.height)
    } finally {
      frame.close()
    }
  }
  const boxOf = () => ref.current?.getBoundingClientRect() ?? image.boxOf()
  return { drawFrame, setImageUrl: image.setImageUrl, surface: <VideoSurface />, boxOf }
}
