import { effect } from '@sand/reactive'

const surfaceClass = 'block h-full w-full object-contain select-none'

export function imageStream(alt: string) {
  const image = new Image()
  image.alt = alt
  image.draggable = false
  image.className = 'hidden'
  const setImageUrl = (url: string) => {
    image.src = url
    if (image.className === 'hidden') image.className = surfaceClass
  }
  return { image, setImageUrl, mount: (host: HTMLElement) => host.append(image), boxOf: () => image.getBoundingClientRect() }
}

export function videoStream(alt: string, useImage: () => boolean) {
  const { image, setImageUrl } = imageStream(alt)
  const canvas = document.createElement('canvas')
  canvas.className = surfaceClass
  const surface = () => (useImage() ? image : canvas)
  const drawFrame = (frame: VideoFrame) => {
    try {
      if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
        canvas.width = frame.displayWidth
        canvas.height = frame.displayHeight
      }
      canvas.getContext('2d')?.drawImage(frame, 0, 0, canvas.width, canvas.height)
    } finally {
      frame.close()
    }
  }
  return { drawFrame, setImageUrl, mount: (host: HTMLElement) => effect(() => host.replaceChildren(surface())), boxOf: () => surface().getBoundingClientRect() }
}
